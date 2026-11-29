import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BybitTestnetAdapter, bybitSign } from '../src/bybit.ts';

function fake(routes: Record<string, unknown>) {
  const calls: Array<{ url: URL; headers: Headers }> = [];
  const f = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, headers: new Headers(init?.headers) });
    const result = routes[url.pathname];
    const body =
      result === undefined
        ? { retCode: 10003, retMsg: 'API key is invalid.' }
        : { retCode: 0, retMsg: 'OK', result };
    return new Response(JSON.stringify(body));
  }) as typeof fetch;
  return { f, calls };
}

const creds = { apiKey: 'KEY', secret: 'SECRET' };
const readOnlyKey = {
  readOnly: 1,
  permissions: { Wallet: ['AccountTransfer'], ContractTrade: [] },
};

describe('BybitTestnetAdapter', () => {
  it('signs GET as hex HMAC of ts + key + recvWindow + query, on the testnet host', async () => {
    const { f, calls } = fake({ '/v5/order/realtime': { list: [{ orderId: '1' }] } });
    const a = new BybitTestnetAdapter(creds, { fetch: f, now: () => 1658384314791 });
    expect(await a.listPending()).toHaveLength(1);
    const c = calls[0]!;
    expect(c.url.host).toBe('api-testnet.bybit.com');
    expect(c.url.search).toBe('?category=linear&settleCoin=USDT');
    const want = createHmac('sha256', 'SECRET')
      .update('1658384314791KEY5000category=linear&settleCoin=USDT')
      .digest('hex');
    expect(c.headers.get('x-bapi-sign')).toBe(want);
    expect(
      bybitSign('SECRET', '1658384314791', 'KEY', '5000', 'category=linear&settleCoin=USDT'),
    ).toBe(want);
    expect(c.headers.get('x-bapi-api-key')).toBe('KEY');
  });

  it('maps balances and counts only open positions', async () => {
    const { f } = fake({
      '/v5/account/wallet-balance': {
        list: [{ coin: [{ coin: 'USDT', walletBalance: '100', equity: '101' }] }],
      },
      '/v5/position/list': { list: [{ size: '0.01' }, { size: '0' }] },
    });
    const a = new BybitTestnetAdapter(creds, { fetch: f });
    expect(await a.balances()).toEqual([{ ccy: 'USDT', availBal: '100', eq: '101' }]);
    expect(await a.positions()).toEqual({ open: 1 });
  });

  it('accepts a read-only key; refuses withdraw, and transfer on a read-write key', async () => {
    const ok = new BybitTestnetAdapter(creds, {
      fetch: fake({ '/v5/user/query-api': readOnlyKey }).f,
    });
    expect(await ok.checkReady()).toEqual({ ok: true });
    const wd = new BybitTestnetAdapter(creds, {
      fetch: fake({ '/v5/user/query-api': { readOnly: 1, permissions: { Wallet: ['Withdraw'] } } })
        .f,
    });
    expect(await wd.checkReady()).toMatchObject({ ok: false, reason: 'KEYS_INVALID' });
    const rw = new BybitTestnetAdapter(creds, {
      fetch: fake({
        '/v5/user/query-api': { readOnly: 0, permissions: { Wallet: ['AccountTransfer'] } },
      }).f,
    });
    expect(await rw.checkReady()).toMatchObject({ ok: false, reason: 'KEYS_INVALID' });
  });

  it('an invalid key is reported, and the live host is refused', async () => {
    const bad = new BybitTestnetAdapter(creds, { fetch: fake({}).f });
    expect(await bad.checkReady()).toMatchObject({
      ok: false,
      detail: expect.stringContaining('10003'),
    });
    expect(() => new BybitTestnetAdapter(creds, { host: 'https://api.bybit.com' })).toThrow();
  });
});
