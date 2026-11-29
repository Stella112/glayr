import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BinanceDemoAdapter, binanceSign } from '../src/binance.ts';

function fakeFetch(routes: Record<string, unknown>) {
  const calls: Array<{ method: string; url: URL; key: string | null }> = [];
  const f = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    calls.push({ method, url, key: new Headers(init?.headers).get('X-MBX-APIKEY') });
    const body = routes[`${method} ${url.pathname}`] ?? { code: -1, msg: 'no route' };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { f, calls };
}

const creds = { apiKey: 'k', secret: 's' };

describe('BinanceDemoAdapter', () => {
  it('signs the query with hex HMAC-SHA256 and sends the key header', async () => {
    const { f, calls } = fakeFetch({
      'POST /fapi/v1/countdownCancelAll': { countdownTime: '10000' },
    });
    const a = new BinanceDemoAdapter(creds, { fetch: f, now: () => 1000 });
    await a.heartbeat(10);
    const c = calls[0]!;
    expect(c.url.host).toBe('demo-fapi.binance.com');
    expect(c.key).toBe('k');
    expect(c.url.searchParams.get('countdownTime')).toBe('10000');
    const sig = c.url.searchParams.get('signature')!;
    const unsigned = c.url.search.slice(1).replace(`&signature=${sig}`, '');
    expect(sig).toBe(createHmac('sha256', 's').update(unsigned).digest('hex'));
    expect(binanceSign('s', unsigned)).toBe(sig);
  });

  it('refuses a window outside the verified 1–10 s range', async () => {
    const a = new BinanceDemoAdapter(creds, { fetch: fakeFetch({}).f });
    await expect(a.heartbeat(60)).rejects.toThrow(/1-10s/);
  });

  it('disarm sends countdownTime 0', async () => {
    const { f, calls } = fakeFetch({ 'POST /fapi/v1/countdownCancelAll': { countdownTime: '0' } });
    await new BinanceDemoAdapter(creds, { fetch: f }).disarm();
    expect(calls[0]!.url.searchParams.get('countdownTime')).toBe('0');
  });

  it('cancelAllNow counts open orders, then cancels them all', async () => {
    const { f, calls } = fakeFetch({
      'GET /fapi/v1/openOrders': [{ orderId: 1 }, { orderId: 2 }],
      'DELETE /fapi/v1/allOpenOrders': { code: 200, msg: 'done' },
    });
    expect(await new BinanceDemoAdapter(creds, { fetch: f }).cancelAllNow()).toEqual({
      cancelled: 2,
    });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      'GET /fapi/v1/openOrders',
      'DELETE /fapi/v1/allOpenOrders',
    ]);
  });

  it('a negative error code means invalid keys', async () => {
    const { f } = fakeFetch({ 'GET /fapi/v1/openOrders': { code: -2015, msg: 'Invalid API-key' } });
    const r = await new BinanceDemoAdapter(creds, { fetch: f }).checkReady();
    expect(r).toMatchObject({ ok: false, reason: 'KEYS_INVALID' });
  });

  it('Truth reads: balances (v3), open orders, positions from the account', async () => {
    const { f, calls } = fakeFetch({
      'GET /fapi/v3/balance': [{ asset: 'USDT', balance: '100', availableBalance: '90' }],
      'GET /fapi/v1/openOrders': [{ orderId: 1 }],
      'GET /fapi/v3/account': { positions: [{ positionAmt: '0.01' }, { positionAmt: '0' }] },
    });
    const a = new BinanceDemoAdapter(creds, { fetch: f });
    expect(await a.balances()).toEqual([{ ccy: 'USDT', availBal: '90', eq: '100' }]);
    expect(await a.listPending()).toHaveLength(1);
    expect(await a.positions()).toEqual({ open: 1 });
    expect(calls.every((c) => c.url.searchParams.has('signature'))).toBe(true);
  });

  it('a -1021 clock error syncs to Binance server time and retries once', async () => {
    let first = true;
    const calls: URL[] = [];
    const f = (async (input: URL | string) => {
      const url = new URL(String(input));
      calls.push(url);
      if (url.pathname === '/fapi/v1/time')
        return new Response(JSON.stringify({ serverTime: 5000 }));
      if (first) {
        first = false;
        return new Response(JSON.stringify({ code: -1021, msg: 'Timestamp outside recvWindow' }));
      }
      return new Response(JSON.stringify([]));
    }) as typeof fetch;
    const a = new BinanceDemoAdapter(creds, { fetch: f, now: () => 7000 });
    expect(await a.listPending()).toEqual([]);
    expect(calls.map((u) => u.pathname)).toEqual([
      '/fapi/v1/openOrders',
      '/fapi/v1/time',
      '/fapi/v1/openOrders',
    ]);
    expect(calls[2]!.searchParams.get('timestamp')).toBe('5000');
  });

  it('refuses the live futures host', () => {
    expect(() => new BinanceDemoAdapter(creds, { host: 'https://fapi.binance.com' })).toThrow();
  });
});
