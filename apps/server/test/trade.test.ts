import { beforeEach, describe, expect, it } from 'vitest';
import {
  TradeEngine,
  validateConfig,
  type DeadMansSwitchExchange,
  type MarketSnapshot,
  type TradeConfig,
  type TradeEvent,
} from '../src/engines/trade.ts';

class FakeExchange implements DeadMansSwitchExchange {
  readonly label = 'OKX demo';
  readonly asset = 'BTC-USDT';
  readonly minWindowS = 10;
  readonly maxWindowS = 120;
  calls: string[] = [];
  ready: Awaited<ReturnType<DeadMansSwitchExchange['checkReady']>> = { ok: true };
  failHeartbeat = false;
  failCancel = false;
  failSnapshot = false;
  openOrders = 2;
  price = 60_000;
  positionsOpen = 0;
  restoreStops: boolean;

  constructor(restoreStops = false) {
    this.restoreStops = restoreStops;
    if (restoreStops) {
      this.restoreProtectiveStops = async () => {
        this.calls.push('restoreStops');
        return { restored: 1 };
      };
    }
  }
  restoreProtectiveStops?: () => Promise<{ restored: number }>;
  tightenProtectiveStops?: (pct: number) => Promise<{ tightened: number }>;

  async checkReady() {
    this.calls.push('checkReady');
    return this.ready;
  }
  async heartbeat(windowS: number) {
    this.calls.push(`heartbeat:${windowS}`);
    if (this.failHeartbeat) throw new Error('ECONNRESET');
  }
  async disarm() {
    this.calls.push('disarm');
  }
  async cancelAllNow() {
    this.calls.push('cancelAllNow');
    if (this.failCancel) throw new Error('network down');
    const n = this.openOrders;
    this.openOrders = 0;
    return { cancelled: n };
  }
  async snapshot(): Promise<MarketSnapshot> {
    this.calls.push('snapshot');
    if (this.failSnapshot) throw new Error('timeout');
    return { openOrders: this.openOrders, positionsOpen: this.positionsOpen, price: this.price };
  }
}

const CFG: TradeConfig = { heartbeatIntervalS: 30, windowS: 60, presenceTimeoutS: 15 };
const S = 1000;

let ex: FakeExchange;
let engine: TradeEngine;
let events: TradeEvent[];
let t: number;

async function armedAt(now: number) {
  await engine.presence(true, 'simulated', now);
  return engine.arm(now);
}

beforeEach(() => {
  ex = new FakeExchange();
  engine = new TradeEngine(ex, CFG);
  events = [];
  engine.onEvent((e) => events.push(e));
  t = 1_000_000;
});

const states = () =>
  events.filter((e) => e.type === 'STATE').map((e) => (e.type === 'STATE' ? e.to : ''));

describe('validateConfig', () => {
  it('accepts the default config', () => expect(validateConfig(CFG, ex)).toBeNull());
  it('rejects a window outside the exchange range (OKX 10-120 s)', () => {
    expect(validateConfig({ ...CFG, windowS: 5 }, ex)).toMatch(/outside/);
    expect(validateConfig({ ...CFG, windowS: 121 }, ex)).toMatch(/outside/);
  });
  it('rejects a heartbeat interval >= window', () => {
    expect(validateConfig({ ...CFG, heartbeatIntervalS: 60 }, ex)).toMatch(/interval/);
  });
});

describe('arming (DISARMED → ARMING → ARMED, or BLOCKED)', () => {
  it('starts DISARMED', () => expect(engine.status().state).toBe('DISARMED'));

  it('arms when worn, fresh and the exchange is ready', async () => {
    const s = await armedAt(t);
    expect(s.state).toBe('ARMED');
    expect(states()).toEqual(['ARMING', 'ARMED']);
    expect(ex.calls).toEqual(['checkReady', 'heartbeat:60']);
    expect(s.lastHeartbeatAt).toBe(t);
  });

  it('BLOCKED when there is no wear signal (never fails open)', async () => {
    const s = await engine.arm(t);
    expect(s.state).toBe('BLOCKED');
    expect(s.blockReason).toBe('WEAR_SIGNAL_OFF');
    expect(ex.calls).toEqual([]);
  });

  it('BLOCKED when the wear source reports none', async () => {
    await engine.presence(true, 'none', t);
    expect((await engine.arm(t)).blockReason).toBe('WEAR_SIGNAL_OFF');
  });

  it('BLOCKED when not wearing', async () => {
    await engine.presence(false, 'simulated', t);
    expect((await engine.arm(t)).blockReason).toBe('NOT_WEARING');
  });

  it('BLOCKED when presence is stale', async () => {
    await engine.presence(true, 'simulated', t);
    expect((await engine.arm(t + 16 * S)).blockReason).toBe('PRESENCE_STALE');
  });

  it('BLOCKED on invalid keys', async () => {
    ex.ready = { ok: false, reason: 'KEYS_INVALID', detail: 'withdraw permission present' };
    const s = await armedAt(t);
    expect(s.state).toBe('BLOCKED');
    expect(s.blockReason).toBe('KEYS_INVALID');
    expect(states()).toEqual(['ARMING', 'BLOCKED']);
  });

  it('BLOCKED when the first heartbeat fails', async () => {
    ex.failHeartbeat = true;
    const s = await armedAt(t);
    expect(s.blockReason).toBe('EXCHANGE_UNREACHABLE');
  });

  it('BLOCKED on an invalid config before touching the exchange', async () => {
    engine = new TradeEngine(ex, { ...CFG, windowS: 5 });
    await engine.presence(true, 'simulated', t);
    expect((await engine.arm(t)).blockReason).toBe('CONFIG_INVALID');
    expect(ex.calls).toEqual([]);
  });

  it('can re-arm from BLOCKED once the problem is fixed', async () => {
    await engine.presence(false, 'simulated', t);
    await engine.arm(t);
    await engine.presence(true, 'simulated', t + S);
    expect((await engine.arm(t + S)).state).toBe('ARMED');
  });

  it('arming twice is a no-op', async () => {
    await armedAt(t);
    ex.calls = [];
    expect((await engine.arm(t + S)).state).toBe('ARMED');
    expect(ex.calls).toEqual([]);
  });
});

describe('heartbeat loop (ARMED)', () => {
  beforeEach(async () => {
    await armedAt(t);
    ex.calls = [];
  });

  it('heartbeats only when the interval has passed', async () => {
    await engine.presence(true, 'simulated', t + 10 * S);
    await engine.tick(t + 10 * S);
    expect(ex.calls).toEqual([]);
    await engine.presence(true, 'simulated', t + 30 * S);
    await engine.tick(t + 30 * S);
    expect(ex.calls).toEqual(['heartbeat:60']);
  });

  it('a failed heartbeat keeps ARMED (fail closed — exchange fires on its own)', async () => {
    ex.failHeartbeat = true;
    await engine.presence(true, 'simulated', t + 30 * S);
    await engine.tick(t + 30 * S);
    const s = engine.status();
    expect(s.state).toBe('ARMED');
    expect(s.heartbeatFailures).toBe(1);
    expect(s.lastHeartbeatAt).toBe(t);
    expect(events.some((e) => e.type === 'HEARTBEAT_FAILED')).toBe(true);
    ex.failHeartbeat = false;
    await engine.presence(true, 'simulated', t + 60 * S);
    await engine.tick(t + 60 * S);
    expect(engine.status().heartbeatFailures).toBe(0);
  });

  it('never heartbeats once presence is stale (→ AWAY on PING_TIMEOUT)', async () => {
    await engine.tick(t + 16 * S);
    expect(engine.status().state).toBe('AWAY');
    expect(ex.calls).not.toContain('heartbeat:60');
    expect(events.find((e) => e.type === 'AWAY')).toMatchObject({
      cause: 'PING_TIMEOUT',
      cancelled: 2,
    });
  });
});

describe('AWAY and RETURNING', () => {
  beforeEach(async () => {
    await armedAt(t);
    ex.calls = [];
    events = [];
  });

  it('glasses off → AWAY: snapshot, cancel now, no more heartbeats', async () => {
    await engine.presence(false, 'simulated', t + 5 * S);
    expect(engine.status().state).toBe('AWAY');
    // snapshot before, cancel, then ask the exchange what is left (exchange-confirmed cancellation)
    expect(ex.calls).toEqual(['snapshot', 'cancelAllNow', 'snapshot']);
    expect(events.find((e) => e.type === 'AWAY')).toMatchObject({
      cause: 'GLASSES_OFF',
      cancelled: 2,
      cancelFailed: false,
    });
    await engine.tick(t + 40 * S);
    expect(ex.calls).not.toContain('heartbeat:60');
  });

  it('tighten stops on take-off: called after the cancel, reported on return', async () => {
    const tightenEx = new FakeExchange();
    const pcts: number[] = [];
    tightenEx.tightenProtectiveStops = async (pct: number) => {
      tightenEx.calls.push('tightenStops');
      pcts.push(pct);
      return { tightened: 1 };
    };
    const e2 = new TradeEngine(tightenEx, { ...CFG, tightenStopsPct: 2 });
    const ev: TradeEvent[] = [];
    e2.onEvent((x) => ev.push(x));
    await e2.presence(true, 'simulated', t);
    await e2.arm(t);
    tightenEx.calls = [];
    await e2.presence(false, 'simulated', t + 5 * S);
    expect(tightenEx.calls).toEqual(['snapshot', 'cancelAllNow', 'tightenStops', 'snapshot']);
    expect(pcts).toEqual([2]);
    await e2.presence(true, 'simulated', t + 60 * S);
    const rep = ev.find((x) => x.type === 'AWAY_REPORT');
    expect(rep && rep.type === 'AWAY_REPORT' ? rep.report.stopsTightened : undefined).toBe(1);
  });

  it('no tighten setting → stops are left alone', async () => {
    let called = false;
    ex.tightenProtectiveStops = async () => {
      called = true;
      return { tightened: 0 };
    };
    await engine.presence(false, 'simulated', t + 5 * S);
    expect(called).toBe(false);
  });

  it('wear source lost while ARMED → AWAY', async () => {
    await engine.presence(true, 'none', t + 5 * S);
    expect(engine.status().state).toBe('AWAY');
  });

  it('cancel failure on AWAY is reported, state still AWAY', async () => {
    ex.failCancel = true;
    await engine.presence(false, 'simulated', t + 5 * S);
    expect(engine.status().state).toBe('AWAY');
    expect(events.find((e) => e.type === 'AWAY')).toMatchObject({
      cancelled: 0,
      cancelFailed: true,
    });
  });

  it('glasses back on → RETURNING → away report → DISARMED until an explicit re-arm', async () => {
    await engine.presence(false, 'simulated', t + 5 * S);
    ex.price = 57_600; // -4 %
    await engine.presence(true, 'simulated', t + 65 * S);
    expect(states()).toEqual(['AWAY', 'RETURNING', 'DISARMED']);
    const report = engine.status().lastAwayReport!;
    expect(report).toMatchObject({
      cause: 'GLASSES_OFF',
      cancelled: 2,
      openOrdersNow: 0,
      positionsOpen: 0,
      awayMs: 60 * S,
    });
    expect(report.pricePct).toBeCloseTo(-4, 5);
    expect(report).toMatchObject({ openOrdersAfterCancel: 0, needsRearm: true });
    expect(ex.calls.at(-1)).toBe('disarm'); // exchange timer off; nothing heartbeats until re-armed
    expect((await engine.arm(t + 66 * S)).state).toBe('ARMED');
  });

  it('with explicitRearm: false the old flow still re-arms by itself', async () => {
    engine = new TradeEngine(ex, { ...CFG, explicitRearm: false });
    await armedAt(t);
    await engine.presence(false, 'simulated', t + 5 * S);
    await engine.presence(true, 'simulated', t + 10 * S);
    expect(engine.status().state).toBe('ARMED');
    expect(engine.status().lastAwayReport?.needsRearm).toBe(false);
  });

  it('report without prices when snapshots fail', async () => {
    ex.failSnapshot = true;
    await engine.presence(false, 'simulated', t + 5 * S);
    await engine.presence(true, 'simulated', t + 10 * S);
    const r = engine.status().lastAwayReport!;
    expect(r.pricePct).toBeUndefined();
    expect(engine.status().state).toBe('DISARMED');
  });

  it('auto re-arm failure after return → BLOCKED, report still produced', async () => {
    engine = new TradeEngine(ex, { ...CFG, explicitRearm: false });
    engine.onEvent((e) => events.push(e));
    await armedAt(t);
    events = [];
    await engine.presence(false, 'simulated', t + 5 * S);
    ex.failHeartbeat = true;
    await engine.presence(true, 'simulated', t + 10 * S);
    expect(engine.status().state).toBe('BLOCKED');
    expect(engine.status().blockReason).toBe('EXCHANGE_UNREACHABLE');
    expect(events.some((e) => e.type === 'AWAY_REPORT')).toBe(true);
  });

  it('restores protective stops when the adapter supports it (Binance)', async () => {
    ex = new FakeExchange(true);
    engine = new TradeEngine(ex, CFG);
    await armedAt(t);
    await engine.presence(false, 'simulated', t + 5 * S);
    await engine.presence(true, 'simulated', t + 10 * S);
    expect(ex.calls).toContain('restoreStops');
    expect(engine.status().lastAwayReport?.stopsRestored).toBe(1);
  });

  it('presence while AWAY but still not worn stays AWAY', async () => {
    await engine.presence(false, 'simulated', t + 5 * S);
    await engine.presence(false, 'simulated', t + 10 * S);
    expect(engine.status().state).toBe('AWAY');
    expect(ex.calls.filter((c) => c === 'cancelAllNow')).toHaveLength(1);
  });
});

describe('disarm and kill', () => {
  it('disarm from ARMED → DISARMED and turns the exchange timer off', async () => {
    await armedAt(t);
    const s = await engine.disarm();
    expect(s.state).toBe('DISARMED');
    expect(ex.calls.at(-1)).toBe('disarm');
  });

  it('disarm from AWAY → DISARMED', async () => {
    await armedAt(t);
    await engine.presence(false, 'simulated', t + S);
    expect((await engine.disarm()).state).toBe('DISARMED');
  });

  it('kill cancels now and disarms', async () => {
    await armedAt(t);
    const r = await engine.kill();
    expect(r).toEqual({ cancelled: 2, cancelFailed: false });
    expect(engine.status().state).toBe('DISARMED');
    expect(ex.calls.slice(-2)).toEqual(['cancelAllNow', 'disarm']);
  });

  it('kill reports a failed cancel', async () => {
    await armedAt(t);
    ex.failCancel = true;
    expect(await engine.kill()).toEqual({ cancelled: 0, cancelFailed: true });
  });

  it('presence while DISARMED does nothing on the exchange', async () => {
    await engine.presence(false, 'simulated', t);
    await engine.presence(true, 'simulated', t + S);
    await engine.tick(t + 60 * S);
    expect(ex.calls).toEqual([]);
  });
});

describe('concurrency', () => {
  it('overlapping presence and tick calls are serialized', async () => {
    await armedAt(t);
    ex.calls = [];
    await Promise.all([
      engine.presence(false, 'simulated', t + 5 * S),
      engine.tick(t + 30 * S),
      engine.presence(false, 'simulated', t + 6 * S),
    ]);
    expect(ex.calls.filter((c) => c === 'cancelAllNow')).toHaveLength(1);
    expect(ex.calls).not.toContain('heartbeat:60');
  });
});

describe('session and exposure limits', () => {
  it('max session length: cancels entry orders, disarms, reports', async () => {
    engine = new TradeEngine(ex, { ...CFG, maxSessionS: 600 });
    engine.onEvent((e) => events.push(e));
    await armedAt(t);
    await engine.presence(true, 'simulated', t + 299 * S); // still worn
    await engine.tick(t + 300 * S);
    expect(engine.status().state).toBe('ARMED');
    await engine.presence(true, 'simulated', t + 600 * S);
    await engine.tick(t + 601 * S);
    expect(engine.status().state).toBe('DISARMED');
    expect(events.find((e) => e.type === 'SESSION_EXPIRED')).toMatchObject({ cancelled: 2 });
  });

  it('refuses to arm with more open orders than the limit', async () => {
    engine = new TradeEngine(ex, { ...CFG, maxOpenOrders: 1 });
    const s = await armedAt(t);
    expect(s.state).toBe('BLOCKED');
    expect(s.blockReason).toBe('LIMIT_EXCEEDED');
  });
});
