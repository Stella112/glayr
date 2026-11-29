/**
 * Binance USDⓈ-M futures DEMO adapter (secondary Trade exchange). DEMO ONLY: the host is
 * demo-fapi.binance.com and the safety guard checks every URL (fapi.binance.com is denied).
 *
 * VERIFIED: https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info —
 *   SIGNED = hex HMAC-SHA256(secret, query string) in `signature`, header X-MBX-APIKEY, timestamp, recvWindow.
 * VERIFIED: .../trade/rest-api/Auto-Cancel-All-Open-Orders — POST /fapi/v1/countdownCancelAll
 *   {symbol, countdownTime ms; 0 disables}.
 * VERIFIED (live, fixtures/binance/probe.json): countdownTime 1000 / 5000 / 10000 and 0 accepted;
 *   GET /fapi/v1/openOrders → array; DELETE /fapi/v1/allOpenOrders {symbol} → {code:200};
 *   GET /fapi/v2/ticker/price → {symbol, price, time}; the countdown ALSO cancels algo (stop) orders.
 * UNVERIFIED (docs/UNVERIFIED.md): a futures key-permission endpoint. Demo keys come from demo.binance.com,
 *   which has no withdrawals; Glayr still never requests withdraw permission.
 */
import { createHmac } from 'node:crypto';
import { DEFAULT_ENDPOINTS, assertAllowedUrl } from '@glayr/shared';

/** Range accepted live on demo (fixtures/binance/probe.json). Larger values were not tested. */
export const BINANCE_MIN_WINDOW_S = 1;
export const BINANCE_MAX_WINDOW_S = 10;

export interface BinanceCredentials {
  apiKey: string;
  secret: string;
}

export interface BinanceOptions {
  host?: string;
  symbol?: string; // default BTCUSDT
  fetch?: typeof fetch;
  now?: () => number;
}

export class BinanceError extends Error {
  readonly code: number;
  constructor(code: number, msg: string) {
    super(`Binance ${code}: ${msg}`);
    this.name = 'BinanceError';
    this.code = code;
  }
}

export function binanceSign(secret: string, query: string): string {
  return createHmac('sha256', secret).update(query).digest('hex');
}

export class BinanceDemoAdapter {
  readonly label = 'Binance demo';
  readonly asset: string;
  readonly minWindowS = BINANCE_MIN_WINDOW_S;
  readonly maxWindowS = BINANCE_MAX_WINDOW_S;
  /** The countdown cancels stop orders too (verified); the UI says so when arming. */
  readonly cancelsProtectiveStops = true;
  private readonly creds: BinanceCredentials;
  private readonly host: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(creds: BinanceCredentials, opts: BinanceOptions = {}) {
    this.creds = creds;
    this.host = opts.host ?? DEFAULT_ENDPOINTS.binanceRest;
    this.asset = opts.symbol ?? 'BTCUSDT';
    this.fetchImpl = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
    assertAllowedUrl(this.host, 'binance');
  }

  /** Binance server time minus local time (ms); set after a -1021 "timestamp outside recvWindow". */
  private clockOffsetMs = 0;

  /** VERIFIED: fixtures/binance/probe.json — GET /fapi/v1/time → {serverTime}. */
  private async syncClock(): Promise<void> {
    const t0 = this.now();
    const res = await this.fetchImpl(assertAllowedUrl(`${this.host}/fapi/v1/time`, 'binance'));
    const { serverTime } = (await res.json()) as { serverTime?: number };
    if (typeof serverTime === 'number') this.clockOffsetMs = serverTime - (t0 + this.now()) / 2;
  }

  private async signed<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    params: Record<string, string>,
    retried = false,
  ): Promise<T> {
    try {
      return await this.signedOnce<T>(method, path, params);
    } catch (e) {
      if (!retried && e instanceof BinanceError && e.code === -1021) {
        await this.syncClock();
        return this.signed<T>(method, path, params, true);
      }
      throw e;
    }
  }

  private async signedOnce<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    params: Record<string, string>,
  ): Promise<T> {
    const qs = new URLSearchParams({
      ...params,
      recvWindow: '5000',
      timestamp: String(Math.round(this.now() + this.clockOffsetMs)),
    });
    qs.append('signature', binanceSign(this.creds.secret, qs.toString()));
    const url = assertAllowedUrl(`${this.host}${path}?${qs}`, 'binance');
    const res = await this.fetchImpl(url, {
      method,
      headers: { 'X-MBX-APIKEY': this.creds.apiKey },
    });
    const body = (await res.json()) as T & { code?: number; msg?: string };
    // Errors come back as {code: negative, msg}; DELETE allOpenOrders succeeds with {code: 200}.
    if (!res.ok || (typeof body.code === 'number' && body.code < 0)) {
      throw new BinanceError(body.code ?? res.status, body.msg ?? res.statusText);
    }
    return body;
  }

  async checkReady(): Promise<
    { ok: true } | { ok: false; reason: 'KEYS_INVALID' | 'EXCHANGE_UNREACHABLE'; detail: string }
  > {
    try {
      await this.listOpen();
      return { ok: true };
    } catch (e) {
      if (e instanceof BinanceError)
        return { ok: false, reason: 'KEYS_INVALID', detail: e.message };
      return { ok: false, reason: 'EXCHANGE_UNREACHABLE', detail: (e as Error).message };
    }
  }

  async heartbeat(windowS: number): Promise<void> {
    if (!(windowS >= BINANCE_MIN_WINDOW_S && windowS <= BINANCE_MAX_WINDOW_S)) {
      throw new Error(
        `Binance countdown must be ${BINANCE_MIN_WINDOW_S}-${BINANCE_MAX_WINDOW_S}s, got ${windowS}`,
      );
    }
    await this.signed('POST', '/fapi/v1/countdownCancelAll', {
      symbol: this.asset,
      countdownTime: String(Math.round(windowS * 1000)),
    });
  }

  async disarm(): Promise<void> {
    await this.signed('POST', '/fapi/v1/countdownCancelAll', {
      symbol: this.asset,
      countdownTime: '0',
    });
  }

  async listOpen(): Promise<Array<{ orderId: number }>> {
    return this.signed('GET', '/fapi/v1/openOrders', { symbol: this.asset });
  }

  async cancelAllNow(): Promise<{ cancelled: number }> {
    const open = await this.listOpen();
    if (open.length === 0) return { cancelled: 0 };
    await this.signed('DELETE', '/fapi/v1/allOpenOrders', { symbol: this.asset });
    return { cancelled: open.length };
  }

  /** Resting LIMIT GTC order (VERIFIED: probe — POST /fapi/v1/order {symbol, side, type, timeInForce, quantity, price}). */
  async placeLimit(side: 'buy' | 'sell', px: string, sz: string): Promise<string> {
    const r = await this.signed<{ orderId: number }>('POST', '/fapi/v1/order', {
      symbol: this.asset,
      side: side.toUpperCase(),
      type: 'LIMIT',
      timeInForce: 'GTC',
      quantity: sz,
      price: px,
    });
    return String(r.orderId);
  }

  async lastPrice(): Promise<number | undefined> {
    const url = assertAllowedUrl(
      `${this.host}/fapi/v2/ticker/price?symbol=${this.asset}`,
      'binance',
    );
    const res = await this.fetchImpl(url);
    const n = Number(((await res.json()) as { price?: string }).price);
    return Number.isFinite(n) ? n : undefined;
  }

  // ── Truth reads (read-only) ────────────────────────────────────────────────────────────────────────────

  /**
   * VERIFIED: .../account/rest-api/Futures-Account-Balance-V3 — GET /fapi/v3/balance (signed) → array of
   * {asset, balance, crossWalletBalance, availableBalance, …}.
   */
  async balances(): Promise<Array<{ ccy: string; availBal: string; eq: string }>> {
    const rows = await this.signed<
      Array<{ asset: string; balance?: string; availableBalance?: string }>
    >('GET', '/fapi/v3/balance', {});
    return rows.map((r) => ({
      ccy: r.asset,
      availBal: r.availableBalance ?? '0',
      eq: r.balance ?? '0',
    }));
  }

  /** Open orders on the configured symbol (Truth: "is there a pending order?"). */
  async listPending(): Promise<unknown[]> {
    return this.listOpen();
  }

  /**
   * Open positions. VERIFIED: account docs — GET /fapi/v3/account: "positions of all symbols user had position/
   * open orders are returned", each with positionAmt. A non-zero positionAmt is an open position.
   */
  async positions(): Promise<{ open: number }> {
    const acct = await this.signed<{ positions?: Array<{ positionAmt?: string }> }>(
      'GET',
      '/fapi/v3/account',
      {},
    );
    return { open: (acct.positions ?? []).filter((p) => Number(p.positionAmt) !== 0).length };
  }

  async snapshot(): Promise<{ openOrders: number; positionsOpen: number; price?: number }> {
    const [open, price, pos] = await Promise.all([
      this.listOpen(),
      this.lastPrice().catch(() => undefined),
      this.positions().catch(() => undefined),
    ]);
    return {
      openOrders: open.length,
      positionsOpen: pos?.open ?? 0,
      ...(price !== undefined ? { price } : {}),
    };
  }
}
