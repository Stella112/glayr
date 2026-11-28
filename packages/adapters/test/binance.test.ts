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

  it('refuses the live futures host', () => {
    expect(() => new BinanceDemoAdapter(creds, { host: 'https://fapi.binance.com' })).toThrow();
  });
});
