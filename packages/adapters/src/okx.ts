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
  private readonly creds: OkxCredentials;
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

  // ── Dead-man's switch (implements the server's DeadMansSwitchExchange) ──────────────────────────────────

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

  async snapshot(): Promise<{ openOrders: number; positionsOpen: number; price?: number }> {
    const [pending, price] = await Promise.all([
      this.listPending(),
      this.lastPrice().catch(() => undefined),
    ]);
    // Spot demo account: no derivative positions (account/positions is for MARGIN/SWAP/FUTURES/OPTION).
    return {
      openOrders: pending.length,
      positionsOpen: 0,
      ...(price !== undefined ? { price } : {}),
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
