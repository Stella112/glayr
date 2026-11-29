/**
 * OKX demo-trading adapter. DEMO ONLY: every private request carries `x-simulated-trading: 1` and the safety guard
 * checks host + header before each call.
 *
 * VERIFIED (auth): https://www.okx.com/docs-v5/en/#overview-rest-authentication — headers OK-ACCESS-KEY / -SIGN /
 *   -TIMESTAMP / -PASSPHRASE; sign = Base64(HMAC-SHA256(ts + METHOD + requestPath(+?query) + body)); ts ISO 8601 ms.
 *   Demo header + REST host: #overview-demo-trading-services.
 * VERIFIED (paths): python-okx okx/consts.py; account/config.perm: docs #trading-account-rest-api-get-account-configuration.
 * VERIFIED (live, fixtures/okx/probe.json): place/cancel response data[{ordId, sCode, sMsg}], cancel-all-after
 *   {timeOut} accepts 10–120 s and 0 disarms, `50011` = rate limit, `51000` = parameter error.
 */
import { createHmac } from 'node:crypto';
import {
  DEFAULT_ENDPOINTS,
  assertAllowedUrl,
  assertNoWithdrawPermission,
  assertOkxDemoHeaders,
} from '@glayr/shared';

export const OKX_MIN_WINDOW_S = 10;
export const OKX_MAX_WINDOW_S = 120;
const RATE_LIMIT_CODE = '50011';

export class OkxError extends Error {
  readonly code: string;
  constructor(code: string, msg: string) {
    super(`OKX ${code}: ${msg}`);
    this.name = 'OkxError';
    this.code = code;
  }
}

export interface OkxCredentials {
  apiKey: string;
  secret: string;
  passphrase: string;
}

export interface OkxOptions {
  host?: string;
  instId?: string; // default BTC-USDT spot
  fetch?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

interface OkxEnvelope<T> {
  code: string;
  msg: string;
  data?: T[];
}

export interface OkxOrder {
  ordId: string;
  instId: string;
  side: string;
  px: string;
  sz: string;
  state: string;
}

export function okxSign(
  secret: string,
  ts: string,
  method: string,
  path: string,
  body: string,
): string {
  return createHmac('sha256', secret)
    .update(ts + method + path + body)
    .digest('base64');
}

export class OkxDemoAdapter {
  readonly label = 'OKX demo';
  readonly asset: string;
  readonly minWindowS = OKX_MIN_WINDOW_S;
  readonly maxWindowS = OKX_MAX_WINDOW_S;
  private creds: OkxCredentials;
  private readonly host: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;

  constructor(creds: OkxCredentials, opts: OkxOptions = {}) {
    this.creds = creds;
    this.host = opts.host ?? DEFAULT_ENDPOINTS.okxRest;
    this.asset = opts.instId ?? 'BTC-USDT';
    this.fetchImpl = opts.fetch ?? fetch;
    this.now = opts.now ?? (() => new Date());
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 3;
    assertAllowedUrl(this.host, 'okx');
  }

  /** Signed private request. Retries on the 50011 rate limit; throws OkxError on any non-zero code. */
  async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T[]> {
    const bodyStr = body === undefined ? '' : JSON.stringify(body);
    for (let attempt = 0; ; attempt++) {
      const ts = this.now().toISOString();
      const headers: Record<string, string> = {
        'OK-ACCESS-KEY': this.creds.apiKey,
        'OK-ACCESS-SIGN': okxSign(this.creds.secret, ts, method, path, bodyStr),
        'OK-ACCESS-TIMESTAMP': ts,
        'OK-ACCESS-PASSPHRASE': this.creds.passphrase,
        'Content-Type': 'application/json',
        'x-simulated-trading': '1',
      };
      assertOkxDemoHeaders(headers);
      const url = `${this.host}${path}`;
      assertAllowedUrl(url, 'okx');
      const res = await this.fetchImpl(url, {
        method,
        headers,
        ...(bodyStr ? { body: bodyStr } : {}),
      });
      const json = (await res.json()) as OkxEnvelope<T>;
      if (json.code === RATE_LIMIT_CODE && attempt < this.maxRetries) {
        await this.sleep(1100 * (attempt + 1));
        continue;
      }
      if (json.code !== '0') {
        // Per-order failures arrive as code "1" with the reason in data[].sMsg.
        const first = json.data?.[0] as { sCode?: string; sMsg?: string } | undefined;
        throw new OkxError(
          first?.sCode && first.sCode !== '0' ? first.sCode : json.code,
          first?.sMsg || json.msg,
        );
      }
      return json.data ?? [];
    }
  }

  /** Public (unsigned) GET. */
  async publicGet<T>(path: string): Promise<T[]> {
    const url = `${this.host}${path}`;
    assertAllowedUrl(url, 'okx');
    const json = (await (await this.fetchImpl(url)).json()) as OkxEnvelope<T>;
    if (json.code !== '0') throw new OkxError(json.code, json.msg);
    return json.data ?? [];
  }

  /**
   * Official OKX announcements (public). VERIFIED: python-okx consts ANNOUNCEMENTS + get_announcements(annType,
   * page); live response in fixtures/okx/announcements-and-status.json: data[0].details[] {annType, title, url, pTime}.
   */
  async announcements(): Promise<
    Array<{ annType: string; title: string; url: string; pTime: number }>
  > {
    const [page] = await this.publicGet<{
      details?: Array<{ annType?: string; title?: string; url?: string; pTime?: string }>;
    }>('/api/v5/support/announcements');
    return (page?.details ?? [])
      .filter((d) => d.title && d.url && /^https:\/\/www\.okx\.com\//.test(d.url))
      .map((d) => ({
        annType: d.annType ?? '',
        title: d.title!,
        url: d.url!,
        pTime: Number(d.pTime) || 0,
      }));
  }

  /**
   * Ongoing / scheduled OKX system maintenance (public). VERIFIED path: python-okx consts STATUS + Status.status().
   * Live response was an empty list (no maintenance), so row fields are read defensively (title only).
   */
  async systemStatus(): Promise<Array<{ title: string }>> {
    const rows = await this.publicGet<{ title?: string }>('/api/v5/system/status');
    return rows.filter((r) => r.title).map((r) => ({ title: r.title! }));
  }

  // ── Dead-man's switch (implements the server's DeadMansSwitchExchange) ──────────────────────────────────

  /** Swap the key live (Mini App add / revoke). The next request signs with the new key. */
  setCredentials(creds: OkxCredentials): void {
    this.creds = creds;
  }

  async checkReady(): Promise<
    { ok: true } | { ok: false; reason: 'KEYS_INVALID' | 'EXCHANGE_UNREACHABLE'; detail: string }
  > {
    try {
      const [cfg] = await this.request<{ perm: string }>('GET', '/api/v5/account/config');
      const perms = (cfg?.perm ?? '').split(',').filter(Boolean);
      try {
        assertNoWithdrawPermission(perms);
      } catch (e) {
        return { ok: false, reason: 'KEYS_INVALID', detail: (e as Error).message };
      }
      if (!perms.includes('trade')) {
        return { ok: false, reason: 'KEYS_INVALID', detail: 'key has no trade permission' };
      }
      return { ok: true };
    } catch (e) {
      if (e instanceof OkxError) return { ok: false, reason: 'KEYS_INVALID', detail: e.message };
      return { ok: false, reason: 'EXCHANGE_UNREACHABLE', detail: (e as Error).message };
    }
  }

  /** Permission labels OKX reports for this key (e.g. "read_only", "trade", "withdraw"). */
  async keyPermissions(): Promise<string[]> {
    // VERIFIED: docs #trading-account-rest-api-get-account-configuration (perm), fixtures/okx/probe.json
    const [cfg] = await this.request<{ perm: string }>('GET', '/api/v5/account/config');
    return (cfg?.perm ?? '').split(',').filter(Boolean);
  }

  async heartbeat(windowS: number): Promise<void> {
    if (!(windowS >= OKX_MIN_WINDOW_S && windowS <= OKX_MAX_WINDOW_S)) {
      throw new Error(
        `OKX timeOut must be ${OKX_MIN_WINDOW_S}-${OKX_MAX_WINDOW_S}s, got ${windowS}`,
      );
    }
    await this.request('POST', '/api/v5/trade/cancel-all-after', {
      timeOut: String(Math.round(windowS)),
    });
  }

  async disarm(): Promise<void> {
    await this.request('POST', '/api/v5/trade/cancel-all-after', { timeOut: '0' });
  }

  async listPending(): Promise<OkxOrder[]> {
    return this.request<OkxOrder>(
      'GET',
      `/api/v5/trade/orders-pending?instType=SPOT&instId=${this.asset}`,
    );
  }

  async cancelAllNow(): Promise<{ cancelled: number }> {
    let cancelled = 0;
    for (const o of await this.listPending()) {
      try {
        await this.request('POST', '/api/v5/trade/cancel-order', {
          instId: this.asset,
          ordId: o.ordId,
        });
        cancelled += 1;
      } catch {
        // Keep going; the exchange-side timer covers anything left.
      }
    }
    return { cancelled };
  }

  async lastPrice(): Promise<number | undefined> {
    const [t] = await this.publicGet<{ last: string }>(
      `/api/v5/market/ticker?instId=${this.asset}`,
    );
    const n = Number(t?.last);
    return Number.isFinite(n) ? n : undefined;
  }

  /** Pending protective stop orders (ordType "conditional"); OKX keeps them through cancel-all-after. */
  async protectiveStops(): Promise<number> {
    // VERIFIED: python-okx consts ORDERS_ALGO_PENDING + Trade.order_algos_list(ordType); live response in
    // fixtures/okx/algo-vs-countdown.json (algoId, instId, ordType=conditional, side, sz, slTriggerPx, state).
    const rows = await this.request<{ instId: string }>(
      'GET',
      '/api/v5/trade/orders-algo-pending?ordType=conditional',
    );
    return rows.filter((r) => r.instId === this.asset).length;
  }

  /**
   * "Tighten stops": moves each pending protective stop (ordType conditional, with slTriggerPx) on this instrument
   * to pct% from the last price, only if that is closer than where it is now (never loosens). Market exit kept.
   * VERIFIED (live, fixtures/okx/amend-stop.json): POST /api/v5/trade/amend-algos {instId, algoId, newSlTriggerPx,
   *   newSlOrdPx "-1"} → code 0; orders-algo-pending then shows the new slTriggerPx (state live).
   *   Path/param names from python-okx consts AMEND_ALGO_ORDER and Trade.amend_algo_order.
   */
  async tightenProtectiveStops(pct: number): Promise<{ tightened: number }> {
    if (!(pct > 0 && pct < 50)) throw new Error('tighten pct must be between 0 and 50');
    const last = await this.lastPrice();
    if (!last) return { tightened: 0 };
    const rows = await this.request<{
      algoId: string;
      instId: string;
      side: string;
      slTriggerPx?: string;
    }>('GET', `/api/v5/trade/orders-algo-pending?ordType=conditional&instId=${this.asset}`);
    let tightened = 0;
    for (const r of rows) {
      const cur = Number(r.slTriggerPx);
      if (r.instId !== this.asset || !(cur > 0)) continue;
      // A sell stop protects a long (below the price): move it up. A buy stop protects a short: move it down.
      const target = r.side === 'sell' ? last * (1 - pct / 100) : last * (1 + pct / 100);
      const closer = r.side === 'sell' ? target > cur : target < cur;
      if (!closer) continue;
      try {
        await this.request('POST', '/api/v5/trade/amend-algos', {
          instId: this.asset,
          algoId: r.algoId,
          newSlTriggerPx: target.toFixed(1),
          newSlOrdPx: '-1',
        });
        tightened += 1;
      } catch {
        // Keep going: an untouched stop is still a stop.
      }
    }
    return { tightened };
  }

  /**
   * Leveraged positions and the nearest liquidation, as % of the mark price.
   * VERIFIED: path python-okx consts POSITION_INFO; empty live response in fixtures/okx/positions-and-algo.json.
   * UNVERIFIED (docs summary only, docs/UNVERIFIED.md): field names liqPx / markPx; read defensively.
   */
  async positions(): Promise<{ open: number; liquidationDistancePct?: number }> {
    const rows = await this.request<{ pos?: string; liqPx?: string; markPx?: string }>(
      'GET',
      '/api/v5/account/positions',
    );
    const open = rows.filter((r) => Number(r.pos) !== 0);
    let nearest: number | undefined;
    for (const r of open) {
      const liq = Number(r.liqPx);
      const mark = Number(r.markPx);
      if (liq > 0 && mark > 0) {
        const d = (Math.abs(mark - liq) / mark) * 100;
        nearest = nearest === undefined ? d : Math.min(nearest, d);
      }
    }
    return {
      open: open.length,
      ...(nearest !== undefined ? { liquidationDistancePct: nearest } : {}),
    };
  }

  async snapshot(): Promise<{
    openOrders: number;
    positionsOpen: number;
    price?: number;
    protectiveStops?: number;
    liquidationDistancePct?: number;
  }> {
    const [pending, price, stops, pos] = await Promise.all([
      this.listPending(),
      this.lastPrice().catch(() => undefined),
      this.protectiveStops().catch(() => undefined),
      this.positions().catch(() => undefined),
    ]);
    return {
      openOrders: pending.length,
      positionsOpen: pos?.open ?? 0,
      ...(price !== undefined ? { price } : {}),
      ...(stops !== undefined ? { protectiveStops: stops } : {}),
      ...(pos?.liquidationDistancePct !== undefined
        ? { liquidationDistancePct: pos.liquidationDistancePct }
        : {}),
    };
  }

  // ── Demo helpers and Truth reads ───────────────────────────────────────────────────────────────────────

  async placeLimit(side: 'buy' | 'sell', px: string, sz: string): Promise<string> {
    const [r] = await this.request<{ ordId: string }>('POST', '/api/v5/trade/order', {
      instId: this.asset,
      tdMode: 'cash',
      side,
      ordType: 'limit',
      px,
      sz,
    });
    if (!r?.ordId) throw new OkxError('1', 'no ordId returned');
    return r.ordId;
  }

  async balances(): Promise<Array<{ ccy: string; availBal: string; eq: string }>> {
    const [acct] = await this.request<{
      details: Array<{ ccy: string; availBal: string; eq: string }>;
    }>('GET', '/api/v5/account/balance');
    return acct?.details ?? [];
  }
}
