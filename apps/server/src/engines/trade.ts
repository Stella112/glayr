/**
 * Glayr Trade — presence-locked trading (CLAUDE.md §4 P0-1).
 *
 * Open orders stay live only while the glasses are worn. The server heartbeats the exchange's own dead-man's
 * switch (OKX cancel-all-after / Binance countdownCancelAll) only while presence is fresh AND isWearing is true.
 * If the glasses come off, the server cancels at once. If the server, phone or network dies, heartbeats stop and
 * the EXCHANGE cancels by itself when the window runs out.
 *
 * States: DISARMED → ARMING → ARMED → AWAY → RETURNING → ARMED, plus BLOCKED.
 *
 * Fail-closed rules (Phase 0 findings, docs/PLAN.md):
 * - Never arm without a wear signal (never fail open).
 * - A failed heartbeat is NOT "disarmed": the exchange will fire on its own. Keep state ARMED and report it.
 * - A failed immediate cancel on AWAY is reported as "exchange will cancel within the window".
 *
 * The engine is pure and time-injected: the server calls `tick(now)` about once a second and forwards presence;
 * tests drive it with a fake clock and a fake exchange.
 */

export type TradeState = 'DISARMED' | 'ARMING' | 'ARMED' | 'AWAY' | 'RETURNING' | 'BLOCKED';

export type BlockReason =
  | 'WEAR_SIGNAL_OFF'
  | 'NOT_WEARING'
  | 'PRESENCE_STALE'
  | 'KEYS_INVALID'
  | 'EXCHANGE_UNREACHABLE'
  | 'CONFIG_INVALID'
  | 'LIMIT_EXCEEDED';

export type AwayCause = 'GLASSES_OFF' | 'PING_TIMEOUT';

/** Where the wear signal comes from. 'simulated' = dev panel toggle (SIMULATED SIGNAL), 'none' = unavailable. */
export type WearSignalSource = 'device' | 'simulated' | 'none';

export interface MarketSnapshot {
  openOrders: number;
  positionsOpen: number;
  price?: number;
  /** Protective stop (algo) orders still pending; OKX keeps them through cancel-all-after (fixture). */
  protectiveStops?: number;
  /** Nearest liquidation, as % of the mark price, for leveraged positions (absent for spot). */
  liquidationDistancePct?: number;
}

/** What the engine needs from an exchange adapter. Implemented by the OKX / Binance demo adapters. */
export interface DeadMansSwitchExchange {
  readonly label: string; // e.g. 'OKX demo'
  readonly asset: string; // e.g. 'BTC-USDT'
  readonly minWindowS: number;
  readonly maxWindowS: number;
  /** Keys valid, no withdraw permission, host allowlisted, exchange reachable. */
  checkReady(): Promise<
    { ok: true } | { ok: false; reason: 'KEYS_INVALID' | 'EXCHANGE_UNREACHABLE'; detail: string }
  >;
  /** Arm or refresh the exchange-side timer. */
  heartbeat(windowS: number): Promise<void>;
  /** Turn the exchange-side timer off. */
  disarm(): Promise<void>;
  /** Cancel regular open orders now; returns how many were cancelled. */
  cancelAllNow(): Promise<{ cancelled: number }>;
  snapshot(): Promise<MarketSnapshot>;
  /** Optional: re-place protective stops after a cancel (Binance countdown also cancels algo orders). */
  restoreProtectiveStops?(): Promise<{ restored: number }>;
  /** Optional: move protective stops closer to the price (pct below/above it) when the user goes away. */
  tightenProtectiveStops?(pct: number): Promise<{ tightened: number }>;
}

export interface TradeConfig {
  heartbeatIntervalS: number;
  windowS: number;
  presenceTimeoutS: number;
  /** After the user comes back, stay DISARMED until they re-arm (default true). */
  explicitRearm?: boolean;
  /** End an armed session after this long: cancel entry orders and disarm. */
  maxSessionS?: number;
  /** Refuse to arm with more open orders than this. */
  maxOpenOrders?: number;
  /** When the glasses come off, tighten protective stops to this % from the price (off when absent). */
  tightenStopsPct?: number;
}

export interface AwayReport {
  cause: AwayCause;
  awayMs: number;
  cancelled: number;
  cancelFailed: boolean;
  priceBefore?: number;
  priceAfter?: number;
  pricePct?: number;
  openOrdersNow: number;
  positionsOpen: number;
  stopsRestored?: number;
  /** Protective stops moved closer to the price when the glasses came off. */
  stopsTightened?: number;
  /** Asked from the exchange right after the cancel: regular orders still open (should be 0). */
  openOrdersAfterCancel?: number;
  /** Protective stops still pending on the exchange. */
  protectiveStops?: number;
  liquidationDistancePct?: number;
  /** True when Glayr now waits for an explicit re-arm. */
  needsRearm: boolean;
}

export interface TradeStatus {
  state: TradeState;
  exchange: string;
  asset: string;
  wearSource: WearSignalSource;
  blockReason?: BlockReason;
  blockDetail?: string;
  lastHeartbeatAt?: number;
  heartbeatFailures: number;
  lastAwayReport?: AwayReport;
}

export type TradeEvent =
  | { type: 'STATE'; from: TradeState; to: TradeState; status: TradeStatus }
  | { type: 'HEARTBEAT_FAILED'; failures: number; detail: string }
  | { type: 'AWAY'; cause: AwayCause; cancelled: number; cancelFailed: boolean }
  | { type: 'AWAY_REPORT'; report: AwayReport }
  | { type: 'SESSION_EXPIRED'; cancelled: number; cancelFailed: boolean; sessionMs: number };

export function validateConfig(
  cfg: TradeConfig,
  ex: Pick<DeadMansSwitchExchange, 'minWindowS' | 'maxWindowS'>,
): string | null {
  if (!(cfg.windowS >= ex.minWindowS && cfg.windowS <= ex.maxWindowS)) {
    return `window ${cfg.windowS}s outside exchange range ${ex.minWindowS}-${ex.maxWindowS}s`;
  }
  if (!(cfg.heartbeatIntervalS > 0 && cfg.heartbeatIntervalS < cfg.windowS)) {
    return `heartbeat interval ${cfg.heartbeatIntervalS}s must be > 0 and < window ${cfg.windowS}s`;
  }
  if (!(cfg.presenceTimeoutS > 0)) return 'presence timeout must be > 0';
  return null;
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class TradeEngine {
  private state: TradeState = 'DISARMED';
  private blockReason: BlockReason | undefined;
  private blockDetail: string | undefined;
  private lastPresenceAt: number | undefined;
  private isWearing = false;
  private wearSource: WearSignalSource = 'none';
  private lastHeartbeatAt: number | undefined;
  private lastHeartbeatAttemptAt: number | undefined;
  private heartbeatFailures = 0;
  private awayStartedAt = 0;
  private awayCause: AwayCause = 'GLASSES_OFF';
  private awayCancelled = 0;
  private awayCancelFailed = false;
  private awayAfterCancel: MarketSnapshot | undefined;
  private armedAt = 0;
  private snapshotBefore: MarketSnapshot | undefined;
  private lastAwayReport: AwayReport | undefined;
  private busy: Promise<void> = Promise.resolve();
  private readonly listeners: Array<(e: TradeEvent) => void> = [];
  private readonly exchange: DeadMansSwitchExchange;
  private cfg: TradeConfig;

  constructor(exchange: DeadMansSwitchExchange, cfg: TradeConfig) {
    this.exchange = exchange;
    this.cfg = { ...cfg };
  }

  /** Mini App trading policy: applies from the next check (session length is measured from arming). */
  updateLimits(l: { maxSessionS?: number | null; maxOpenOrders?: number | null }): void {
    const next: TradeConfig = { ...this.cfg };
    if (l.maxSessionS !== undefined) {
      if (l.maxSessionS === null) delete next.maxSessionS;
      else next.maxSessionS = l.maxSessionS;
    }
    if (l.maxOpenOrders !== undefined) {
      if (l.maxOpenOrders === null) delete next.maxOpenOrders;
      else next.maxOpenOrders = l.maxOpenOrders;
    }
    this.cfg = next;
  }

  limits(): { maxSessionS?: number; maxOpenOrders?: number } {
    return {
      ...(this.cfg.maxSessionS !== undefined ? { maxSessionS: this.cfg.maxSessionS } : {}),
      ...(this.cfg.maxOpenOrders !== undefined ? { maxOpenOrders: this.cfg.maxOpenOrders } : {}),
    };
  }

  onEvent(fn: (e: TradeEvent) => void): () => void {
    this.listeners.push(fn);
    return () => {
      const i = this.listeners.indexOf(fn);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  status(): TradeStatus {
    return {
      state: this.state,
      exchange: this.exchange.label,
      asset: this.exchange.asset,
      wearSource: this.wearSource,
      ...(this.blockReason ? { blockReason: this.blockReason } : {}),
      ...(this.blockDetail ? { blockDetail: this.blockDetail } : {}),
      ...(this.lastHeartbeatAt !== undefined ? { lastHeartbeatAt: this.lastHeartbeatAt } : {}),
      heartbeatFailures: this.heartbeatFailures,
      ...(this.lastAwayReport ? { lastAwayReport: this.lastAwayReport } : {}),
    };
  }

  /** Serialize all transitions so overlapping ticks / presence updates never interleave. */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.busy.then(fn, fn);
    this.busy = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private emit(e: TradeEvent): void {
    for (const l of this.listeners) l(e);
  }

  private setState(to: TradeState, block?: { reason: BlockReason; detail: string }): void {
    const from = this.state;
    this.state = to;
    this.blockReason = block?.reason;
    this.blockDetail = block?.detail;
    this.emit({ type: 'STATE', from, to, status: this.status() });
  }

  private presenceFresh(now: number): boolean {
    return (
      this.lastPresenceAt !== undefined &&
      now - this.lastPresenceAt <= this.cfg.presenceTimeoutS * 1000
    );
  }

  /** Presence ping from the glasses (or the SIMULATED SIGNAL dev toggle). */
  presence(isWearing: boolean, source: WearSignalSource, now: number): Promise<void> {
    return this.run(async () => {
      this.wearSource = source;
      this.isWearing = isWearing && source !== 'none';
      this.lastPresenceAt = source === 'none' ? undefined : now;
      if (this.state === 'ARMED' && !this.isWearing)
        await this.goAway(source === 'none' ? 'PING_TIMEOUT' : 'GLASSES_OFF', now);
      else if (this.state === 'AWAY' && this.isWearing) await this.comeBack(now);
    });
  }

  arm(now: number): Promise<TradeStatus> {
    return this.run(async () => {
      if (this.state === 'ARMED' || this.state === 'AWAY' || this.state === 'RETURNING')
        return this.status();
      const bad = validateConfig(this.cfg, this.exchange);
      if (bad) {
        this.setState('BLOCKED', { reason: 'CONFIG_INVALID', detail: bad });
        return this.status();
      }
      if (this.wearSource === 'none') {
        this.setState('BLOCKED', {
          reason: 'WEAR_SIGNAL_OFF',
          detail: 'No wear signal — Glayr never arms blind',
        });
        return this.status();
      }
      if (!this.presenceFresh(now)) {
        this.setState('BLOCKED', {
          reason: 'PRESENCE_STALE',
          detail: 'No recent presence ping from the glasses',
        });
        return this.status();
      }
      if (!this.isWearing) {
        this.setState('BLOCKED', { reason: 'NOT_WEARING', detail: 'Put the glasses on to arm' });
        return this.status();
      }
      this.setState('ARMING');
      let ready: Awaited<ReturnType<DeadMansSwitchExchange['checkReady']>>;
      try {
        ready = await this.exchange.checkReady();
      } catch (e) {
        ready = { ok: false, reason: 'EXCHANGE_UNREACHABLE', detail: errMsg(e) };
      }
      if (!ready.ok) {
        this.setState('BLOCKED', { reason: ready.reason, detail: ready.detail });
        return this.status();
      }
      try {
        await this.exchange.heartbeat(this.cfg.windowS);
      } catch (e) {
        this.setState('BLOCKED', {
          reason: 'EXCHANGE_UNREACHABLE',
          detail: `arm failed: ${errMsg(e)}`,
        });
        return this.status();
      }
      if (this.cfg.maxOpenOrders !== undefined) {
        try {
          const snap = await this.exchange.snapshot();
          if (snap.openOrders > this.cfg.maxOpenOrders) {
            await this.exchange.disarm().catch(() => undefined);
            this.setState('BLOCKED', {
              reason: 'LIMIT_EXCEEDED',
              detail: `${snap.openOrders} open orders; your limit is ${this.cfg.maxOpenOrders}`,
            });
            return this.status();
          }
        } catch {
          // Snapshot failed: the exchange check above passed; arm anyway (the countdown still protects).
        }
      }
      this.lastHeartbeatAt = now;
      this.lastHeartbeatAttemptAt = now;
      this.heartbeatFailures = 0;
      this.armedAt = now;
      this.setState('ARMED');
      return this.status();
    });
  }

  /** Called by the server about once a second. Drives ping timeouts and the heartbeat loop. */
  tick(now: number): Promise<void> {
    return this.run(async () => {
      if (this.state !== 'ARMED') return;
      if (this.cfg.maxSessionS !== undefined && now - this.armedAt >= this.cfg.maxSessionS * 1000) {
        let cancelled = 0;
        let cancelFailed = false;
        try {
          cancelled = (await this.exchange.cancelAllNow()).cancelled;
        } catch {
          cancelFailed = true; // the exchange timer still fires on its own
        }
        await this.exchange.disarm().catch(() => undefined);
        this.emit({
          type: 'SESSION_EXPIRED',
          cancelled,
          cancelFailed,
          sessionMs: now - this.armedAt,
        });
        this.setState('DISARMED');
        return;
      }
      if (!this.presenceFresh(now)) {
        await this.goAway('PING_TIMEOUT', now);
        return;
      }
      const due =
        this.lastHeartbeatAttemptAt === undefined ||
        now - this.lastHeartbeatAttemptAt >= this.cfg.heartbeatIntervalS * 1000;
      if (!due) return;
      this.lastHeartbeatAttemptAt = now;
      try {
        await this.exchange.heartbeat(this.cfg.windowS);
        this.lastHeartbeatAt = now;
        this.heartbeatFailures = 0;
      } catch (e) {
        // Fail closed: stay ARMED. If heartbeats keep failing, the exchange cancels on its own.
        this.heartbeatFailures += 1;
        this.emit({
          type: 'HEARTBEAT_FAILED',
          failures: this.heartbeatFailures,
          detail: errMsg(e),
        });
      }
    });
  }

  disarm(): Promise<TradeStatus> {
    return this.run(async () => {
      try {
        await this.exchange.disarm();
      } catch {
        // If disarm fails the exchange timer may still fire and cancel orders — the safe direction.
      }
      this.setState('DISARMED');
      return this.status();
    });
  }

  /** Remote kill (/kill): cancel everything now and disarm. */
  kill(): Promise<{ cancelled: number; cancelFailed: boolean }> {
    return this.run(async () => {
      let cancelled = 0;
      let cancelFailed = false;
      try {
        cancelled = (await this.exchange.cancelAllNow()).cancelled;
      } catch {
        cancelFailed = true;
      }
      try {
        await this.exchange.disarm();
      } catch {
        // see disarm()
      }
      this.setState('DISARMED');
      return { cancelled, cancelFailed };
    });
  }

  private awayStopsTightened: number | undefined;

  private async goAway(cause: AwayCause, now: number): Promise<void> {
    this.setState('AWAY');
    this.awayStartedAt = now;
    this.awayCause = cause;
    try {
      this.snapshotBefore = await this.exchange.snapshot();
    } catch {
      this.snapshotBefore = undefined;
    }
    try {
      this.awayCancelled = (await this.exchange.cancelAllNow()).cancelled;
      this.awayCancelFailed = false;
    } catch {
      // The exchange-side timer is still running without heartbeats, so it will cancel within the window.
      this.awayCancelled = 0;
      this.awayCancelFailed = true;
    }
    // "Tighten stops" on take-off: protective stops (kept by the exchange) move closer to the price.
    this.awayStopsTightened = undefined;
    if (this.cfg.tightenStopsPct && this.exchange.tightenProtectiveStops) {
      try {
        this.awayStopsTightened = (
          await this.exchange.tightenProtectiveStops(this.cfg.tightenStopsPct)
        ).tightened;
      } catch {
        this.awayStopsTightened = 0;
      }
    }
    // Exchange-confirmed: ask what is still open right after the cancel.
    try {
      this.awayAfterCancel = await this.exchange.snapshot();
    } catch {
      this.awayAfterCancel = undefined;
    }
    this.emit({
      type: 'AWAY',
      cause,
      cancelled: this.awayCancelled,
      cancelFailed: this.awayCancelFailed,
    });
  }

  private async comeBack(now: number): Promise<void> {
    this.setState('RETURNING');
    let after: MarketSnapshot | undefined;
    try {
      after = await this.exchange.snapshot();
    } catch {
      after = undefined;
    }
    let stopsRestored: number | undefined;
    if (this.exchange.restoreProtectiveStops) {
      try {
        stopsRestored = (await this.exchange.restoreProtectiveStops()).restored;
      } catch {
        stopsRestored = 0;
      }
    }
    const before = this.snapshotBefore?.price;
    const priceAfter = after?.price;
    const report: AwayReport = {
      cause: this.awayCause,
      awayMs: now - this.awayStartedAt,
      cancelled: this.awayCancelled,
      cancelFailed: this.awayCancelFailed,
      ...(before !== undefined ? { priceBefore: before } : {}),
      ...(priceAfter !== undefined ? { priceAfter } : {}),
      ...(before !== undefined && priceAfter !== undefined && before > 0
        ? { pricePct: ((priceAfter - before) / before) * 100 }
        : {}),
      openOrdersNow: after?.openOrders ?? 0,
      positionsOpen: after?.positionsOpen ?? 0,
      ...(stopsRestored !== undefined ? { stopsRestored } : {}),
      ...(this.awayStopsTightened !== undefined ? { stopsTightened: this.awayStopsTightened } : {}),
      ...(this.awayAfterCancel ? { openOrdersAfterCancel: this.awayAfterCancel.openOrders } : {}),
      ...(after?.protectiveStops !== undefined ? { protectiveStops: after.protectiveStops } : {}),
      ...(after?.liquidationDistancePct !== undefined
        ? { liquidationDistancePct: after.liquidationDistancePct }
        : {}),
      needsRearm: this.cfg.explicitRearm !== false,
    };
    this.lastAwayReport = report;
    if (this.cfg.explicitRearm !== false) {
      // Explicit re-arm: turn the exchange timer off and wait for the user to arm again.
      await this.exchange.disarm().catch(() => undefined);
      this.emit({ type: 'AWAY_REPORT', report });
      this.setState('DISARMED');
      return;
    }
    this.emit({ type: 'AWAY_REPORT', report });
    try {
      await this.exchange.heartbeat(this.cfg.windowS);
      this.lastHeartbeatAt = now;
      this.lastHeartbeatAttemptAt = now;
      this.heartbeatFailures = 0;
      this.setState('ARMED');
    } catch (e) {
      this.setState('BLOCKED', {
        reason: 'EXCHANGE_UNREACHABLE',
        detail: `re-arm failed: ${errMsg(e)}`,
      });
    }
  }
}
