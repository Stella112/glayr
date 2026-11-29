/**
 * Bybit TESTNET account reads (read-only). Used by Truth when a message claims to be from Bybit, so the claim is
 * checked against the user's Bybit testnet account. Never places, cancels or moves anything.
 *
 * VERIFIED: https://bybit-exchange.github.io/docs/v5/guide — testnet REST https://api-testnet.bybit.com; headers
 *   X-BAPI-API-KEY, X-BAPI-TIMESTAMP (ms), X-BAPI-SIGN, X-BAPI-RECV-WINDOW; GET sign = lowercase hex
 *   HMAC_SHA256(timestamp + apiKey + recvWindow + queryString); envelope {retCode (0 = ok), retMsg, result, time}.
 * VERIFIED: /docs/v5/account/wallet-balance (accountType=UNIFIED → result.list[].coin[] {coin, equity,
 *   walletBalance}); /docs/v5/order/open-order (GET /v5/order/realtime, category=linear needs settleCoin|symbol;
 *   result.list[]); /docs/v5/position (GET /v5/position/list, linear + settleCoin → only size > 0);
 *   /docs/v5/user/apikey-info (GET /v5/user/query-api → result.readOnly, result.permissions.Wallet may hold
 *   "Withdraw"); /docs/v5/error (10003 invalid key, 10004 bad sign).
 * UNVERIFIED (docs/UNVERIFIED.md): deposit/withdrawal records on testnet (not stated) → wallet history stays MOCK.
 */
import { createHmac } from 'node:crypto';
import { assertAllowedUrl, assertNoWithdrawPermission } from '@glayr/shared';

export const BYBIT_TESTNET_REST = 'https://api-testnet.bybit.com';

export interface BybitCredentials {
  apiKey: string;
  secret: string;
}

export interface BybitOptions {
  host?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export class BybitError extends Error {
  readonly code: number;
  constructor(code: number, msg: string) {
    super(`Bybit ${code}: ${msg}`);
    this.name = 'BybitError';
    this.code = code;
  }
}

export function bybitSign(
  secret: string,
  ts: string,
  apiKey: string,
  recvWindow: string,
  query: string,
): string {
  return createHmac('sha256', secret)
    .update(ts + apiKey + recvWindow + query)
    .digest('hex');
}

const RECV_WINDOW = '5000';

export class BybitTestnetAdapter {
  readonly label = 'Bybit testnet';
  private readonly creds: BybitCredentials;
  private readonly host: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(creds: BybitCredentials, opts: BybitOptions = {}) {
    this.creds = creds;
    this.host = opts.host ?? BYBIT_TESTNET_REST;
    this.fetchImpl = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
    assertAllowedUrl(this.host, 'bybit');
  }

  private async get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const query = new URLSearchParams(params).toString();
    const ts = String(this.now());
    const url = assertAllowedUrl(`${this.host}${path}${query ? `?${query}` : ''}`, 'bybit');
    const res = await this.fetchImpl(url, {
      headers: {
        'X-BAPI-API-KEY': this.creds.apiKey,
        'X-BAPI-TIMESTAMP': ts,
        'X-BAPI-RECV-WINDOW': RECV_WINDOW,
        'X-BAPI-SIGN': bybitSign(this.creds.secret, ts, this.creds.apiKey, RECV_WINDOW, query),
      },
    });
    const body = (await res.json().catch(() => ({}))) as {
      retCode?: number;
      retMsg?: string;
      result?: T;
    };
    if (body.retCode !== 0 || body.result === undefined) {
      throw new BybitError(body.retCode ?? res.status, body.retMsg ?? res.statusText);
    }
    return body.result;
  }

  /** Permission labels of this key, lowercased; includes "withdraw" if the key can withdraw. */
  async keyPermissions(): Promise<{ readOnly: boolean; perms: string[] }> {
    const r = await this.get<{ readOnly?: number; permissions?: Record<string, string[]> }>(
      '/v5/user/query-api',
    );
    const perms = Object.values(r.permissions ?? {})
      .flat()
      .map((p) => p.toLowerCase());
    return { readOnly: r.readOnly === 1, perms };
  }

  async checkReady(): Promise<
    { ok: true } | { ok: false; reason: 'KEYS_INVALID' | 'EXCHANGE_UNREACHABLE'; detail: string }
  > {
    try {
      const { readOnly, perms } = await this.keyPermissions();
      try {
        // Withdraw is never allowed, even on a read-only key. Transfer scopes are listed on read-only keys too
        // (docs example: readOnly 1 with Wallet AccountTransfer), but such a key cannot write, so only a
        // read-write key must have none.
        if (perms.some((p) => /withdraw/.test(p)) || !readOnly) assertNoWithdrawPermission(perms);
      } catch (e) {
        return { ok: false, reason: 'KEYS_INVALID', detail: (e as Error).message };
      }
      return { ok: true };
    } catch (e) {
      if (e instanceof BybitError) return { ok: false, reason: 'KEYS_INVALID', detail: e.message };
      return { ok: false, reason: 'EXCHANGE_UNREACHABLE', detail: (e as Error).message };
    }
  }

  async balances(): Promise<Array<{ ccy: string; availBal: string; eq: string }>> {
    const r = await this.get<{
      list?: Array<{ coin?: Array<{ coin: string; walletBalance?: string; equity?: string }> }>;
    }>('/v5/account/wallet-balance', { accountType: 'UNIFIED' });
    return (r.list ?? []).flatMap((a) =>
      (a.coin ?? []).map((c) => ({
        ccy: c.coin,
        availBal: c.walletBalance ?? '0',
        eq: c.equity ?? '0',
      })),
    );
  }

  /** Open USDT-margined (linear) orders. */
  async listPending(): Promise<unknown[]> {
    const r = await this.get<{ list?: unknown[] }>('/v5/order/realtime', {
      category: 'linear',
      settleCoin: 'USDT',
    });
    return r.list ?? [];
  }

  /** Open USDT-margined positions (only size > 0 are returned with settleCoin). */
  async positions(): Promise<{ open: number }> {
    const r = await this.get<{ list?: Array<{ size?: string }> }>('/v5/position/list', {
      category: 'linear',
      settleCoin: 'USDT',
    });
    return { open: (r.list ?? []).filter((p) => Number(p.size) > 0).length };
  }
}
