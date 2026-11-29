import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDotEnv } from '@glayr/shared';
import { OkxDemoAdapter, OkxError, okxSign } from '../src/okx.ts';

const FIXTURE = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../../fixtures/okx/probe.json'), 'utf8'),
) as Record<string, unknown>;

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

/** Fake fetch that returns queued JSON responses and records each call. */
function fakeFetch(responses: unknown[]) {
  const calls: Call[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      ...(init?.body ? { body: String(init.body) } : {}),
    });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return { json: async () => next } as Response;
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const CREDS = { apiKey: 'test-key', secret: 'test-secret', passphrase: 'test-pass' };
const FIXED = new Date('2026-11-27T12:00:00.000Z');
const mk = (responses: unknown[]) => {
  const f = fakeFetch(responses);
  const ad = new OkxDemoAdapter(CREDS, { fetch: f.fn, now: () => FIXED, sleep: async () => {} });
  return { ad, calls: f.calls };
};

describe('okxSign', () => {
  it('signs ts + METHOD + path(+query) + body, Base64 HMAC-SHA256', () => {
    const s = okxSign(
      'secret',
      '2020-12-08T09:08:57.715Z',
      'GET',
      '/api/v5/account/balance?ccy=BTC',
      '',
    );
    expect(s).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(s).not.toBe(
      okxSign('secret', '2020-12-08T09:08:57.715Z', 'GET', '/api/v5/account/balance', ''),
    );
  });
});

describe('OkxDemoAdapter requests', () => {
  it('always sends the demo header and the auth headers to openapi.okx.com', async () => {
    const { ad, calls } = mk([{ code: '0', msg: '', data: [] }]);
    await ad.heartbeat(60);
    const c = calls[0]!;
    expect(c.url).toBe('https://openapi.okx.com/api/v5/trade/cancel-all-after');
    expect(c.method).toBe('POST');
    expect(c.body).toBe('{"timeOut":"60"}');
    expect(c.headers['x-simulated-trading']).toBe('1');
    expect(c.headers['OK-ACCESS-TIMESTAMP']).toBe(FIXED.toISOString());
    expect(c.headers['OK-ACCESS-SIGN']).toBe(
      okxSign(
        'test-secret',
        FIXED.toISOString(),
        'POST',
        '/api/v5/trade/cancel-all-after',
        '{"timeOut":"60"}',
      ),
    );
  });

  it('refuses a non-allowlisted host at construction', () => {
    expect(() => new OkxDemoAdapter(CREDS, { host: 'https://us.okx.com' })).toThrow(/allowlist/);
  });

  it('rejects windows outside 10-120 s before calling OKX', async () => {
    const { ad, calls } = mk([]);
    await expect(ad.heartbeat(5)).rejects.toThrow(/10-120/);
    await expect(ad.heartbeat(121)).rejects.toThrow(/10-120/);
    expect(calls).toHaveLength(0);
  });

  it('disarm sends timeOut "0"', async () => {
    const { ad, calls } = mk([{ code: '0', msg: '', data: [{ triggerTime: '0' }] }]);
    await ad.disarm();
    expect(calls[0]!.body).toBe('{"timeOut":"0"}');
  });

  it('retries on 50011 rate limit, then succeeds', async () => {
    const { ad, calls } = mk([
      { code: '50011', msg: 'Too Many Requests' },
      { code: '0', msg: '', data: [] },
    ]);
    await ad.heartbeat(30);
    expect(calls).toHaveLength(2);
  });

  it('surfaces per-order errors (sCode/sMsg) as OkxError', async () => {
    const { ad } = mk([
      {
        code: '1',
        msg: 'All operations failed',
        data: [{ ordId: '', sCode: '51008', sMsg: 'insufficient USDT' }],
      },
    ]);
    await expect(ad.placeLimit('buy', '1', '1')).rejects.toMatchObject({ code: '51008' });
  });
});

describe('checkReady', () => {
  it('ok for the captured read_only,trade key', async () => {
    const { ad } = mk([FIXTURE.accountConfig]);
    expect(await ad.checkReady()).toEqual({ ok: true });
  });
  it('KEYS_INVALID when the key can withdraw', async () => {
    const { ad } = mk([{ code: '0', msg: '', data: [{ perm: 'read_only,withdraw,trade' }] }]);
    expect(await ad.checkReady()).toMatchObject({ ok: false, reason: 'KEYS_INVALID' });
  });
  it('KEYS_INVALID when the key cannot trade', async () => {
    const { ad } = mk([{ code: '0', msg: '', data: [{ perm: 'read_only' }] }]);
    expect(await ad.checkReady()).toMatchObject({
      ok: false,
      reason: 'KEYS_INVALID',
      detail: /trade/,
    });
  });
  it('EXCHANGE_UNREACHABLE on a network error', async () => {
    const { ad } = mk([new TypeError('fetch failed')]);
    expect(await ad.checkReady()).toMatchObject({ ok: false, reason: 'EXCHANGE_UNREACHABLE' });
  });
});

describe('tightenProtectiveStops', () => {
  it('moves stops closer to the price only (never looser), with a market exit', async () => {
    const { ad, calls } = mk([
      { code: '0', msg: '', data: [{ last: '60000' }] },
      {
        code: '0',
        msg: '',
        data: [
          { algoId: 'far', instId: 'BTC-USDT', side: 'sell', slTriggerPx: '30000' },
          { algoId: 'close', instId: 'BTC-USDT', side: 'sell', slTriggerPx: '59500' },
          { algoId: 'short', instId: 'BTC-USDT', side: 'buy', slTriggerPx: '90000' },
          { algoId: 'other', instId: 'ETH-USDT', side: 'sell', slTriggerPx: '1000' },
        ],
      },
      { code: '0', msg: '', data: [{ algoId: 'far', sCode: '0' }] },
      { code: '0', msg: '', data: [{ algoId: 'short', sCode: '0' }] },
    ]);
    expect(await ad.tightenProtectiveStops(2)).toEqual({ tightened: 2 });
    const amends = calls.filter((c) => c.url.endsWith('/api/v5/trade/amend-algos'));
    expect(amends.map((c) => JSON.parse(c.body!))).toEqual([
      { instId: 'BTC-USDT', algoId: 'far', newSlTriggerPx: '58800.0', newSlOrdPx: '-1' },
      { instId: 'BTC-USDT', algoId: 'short', newSlTriggerPx: '61200.0', newSlOrdPx: '-1' },
    ]);
  });
});

describe('cancelAllNow and snapshot', () => {
  it('cancels every pending order and counts successes', async () => {
    const { ad, calls } = mk([
      { code: '0', msg: '', data: [{ ordId: 'a' }, { ordId: 'b' }] },
      FIXTURE.cancelOrder,
      { code: '1', msg: 'failed', data: [{ sCode: '51400', sMsg: 'already filled' }] },
    ]);
    expect(await ad.cancelAllNow()).toEqual({ cancelled: 1 });
    expect(calls.map((c) => c.url.split('okx.com')[1])).toEqual([
      '/api/v5/trade/orders-pending?instType=SPOT&instId=BTC-USDT',
      '/api/v5/trade/cancel-order',
      '/api/v5/trade/cancel-order',
    ]);
  });

  it('snapshot uses the captured ticker shape', async () => {
    const { ad } = mk([{ code: '0', msg: '', data: [{ ordId: 'a' }] }, FIXTURE.ticker]);
    const s = await ad.snapshot();
    expect(s.openOrders).toBe(1);
    expect(s.price).toBeGreaterThan(0);
  });

  it('OkxError carries the code', () => {
    expect(new OkxError('51000', 'Parameter timeOut error').code).toBe('51000');
  });
});

// Live demo test — skipped automatically without keys (CLAUDE.md §9).
const envPath = resolve(import.meta.dirname, '../../../.env');
const env: Record<string, string> = existsSync(envPath)
  ? parseDotEnv(readFileSync(envPath, 'utf8'))
  : {};
const live = Boolean(
  env.OKX_DEMO_API_KEY &&
  env.OKX_DEMO_API_SECRET &&
  env.OKX_DEMO_PASSPHRASE &&
  process.env.GLAYR_LIVE,
);

describe.skipIf(!live)('OKX demo live (set GLAYR_LIVE=1)', () => {
  it('checkReady, place, cancel-all-now, disarm', async () => {
    const ad = new OkxDemoAdapter({
      apiKey: env.OKX_DEMO_API_KEY!,
      secret: env.OKX_DEMO_API_SECRET!,
      passphrase: env.OKX_DEMO_PASSPHRASE!,
    });
    expect(await ad.checkReady()).toEqual({ ok: true });
    const price = (await ad.lastPrice())!;
    const px = (Math.floor(price * 0.8 * 10) / 10).toFixed(1);
    const sz = (Math.ceil((10 / Number(px)) * 1e8) / 1e8).toFixed(8);
    await ad.placeLimit('buy', px, sz);
    expect((await ad.cancelAllNow()).cancelled).toBeGreaterThanOrEqual(1);
    await ad.disarm();
    expect(await ad.listPending()).toHaveLength(0);
  }, 30_000);
});
