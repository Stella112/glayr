import { generateKeyPairSync } from 'node:crypto';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { encodeAudioFrame } from '@glayr/shared';
import { buildApp, makeGlassesSender } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { TradeEngine } from '../src/engines/trade.ts';
import { MockWalletHistoryAdapter } from '../src/engines/truth.ts';
import { GlayrRuntime } from '../src/runtime.ts';
import { ReceiptStore } from '../src/receipts.ts';

const SK = 'sk_test_' + 'x'.repeat(40);
const WHSEC = 'whsec_testsecret';
const exchange = {
  label: 'OKX demo',
  asset: 'BTC-USDT',
  minWindowS: 10,
  maxWindowS: 120,
  checkReady: async () => ({ ok: true as const }),
  heartbeat: async () => {},
  disarm: async () => {},
  cancelAllNow: async () => ({ cancelled: 0 }),
  snapshot: async () => ({ openOrders: 0, positionsOpen: 0 }),
  balances: async () => [],
  listPending: async () => [],
};

let app: FastifyInstance;
let runtime: GlayrRuntime;

beforeEach(async () => {
  const sockets = new Map<string, WebSocket>();
  runtime = new GlayrRuntime({
    db: openDb(':memory:'),
    now: Date.now,
    notifier: { send: async () => {} },
    sendToGlasses: makeGlassesSender(sockets),
    trade: new TradeEngine(exchange, { heartbeatIntervalS: 30, windowS: 60, presenceTimeoutS: 15 }),
    truthSource: exchange,
    wallet: new MockWalletHistoryAdapter(),
    guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
  });
  app = await buildApp({
    runtime,
    sockets,
    paystackSecretKey: SK,
    paystackSigningSecret: WHSEC,
    dev: true,
  });
  await app.ready();
});
afterEach(async () => {
  await app.close();
});

const charge = JSON.stringify({
  event: 'charge.success',
  data: {
    status: 'success',
    reference: 'T-1',
    amount: 25_000_000,
    currency: 'NGN',
    paid_at: new Date().toISOString(),
    customer: { first_name: 'Ada', last_name: 'Okafor' },
  },
});

describe('glasses WebSocket', () => {
  it('hello → session + PAIR screen with a 6-digit code', async () => {
    const ws = await app.injectWS('/ws');
    const msgs: Array<Record<string, unknown>> = [];
    const got = new Promise<void>((resolve) => {
      ws.on('message', (d: Buffer) => {
        msgs.push(JSON.parse(d.toString()) as Record<string, unknown>);
        if (msgs.length === 2) resolve();
      });
    });
    ws.send(JSON.stringify({ type: 'hello' }));
    await got;
    expect(msgs[0]).toMatchObject({ type: 'session', paired: false });
    expect(msgs[1]).toMatchObject({ type: 'screen', screen: 'PAIR' });
    expect((msgs[1]!.lines as string[])[1]).toMatch(/^Code: \d{3} \d{3}$/);
    ws.terminate();
  });

  it('binary audio frames reach the runtime only after hello; bad frames are dropped', async () => {
    const seen: Array<{ role: string; bytes: number }> = [];
    runtime.audio = (_id, role, pcm) => void seen.push({ role, bytes: pcm.length });
    const ws = await app.injectWS('/ws');
    const frame = encodeAudioFrame('self', new Uint8Array(3200));
    ws.send(frame); // before hello: ignored
    const hello = new Promise<void>((r) => ws.once('message', () => r()));
    ws.send(JSON.stringify({ type: 'hello' }));
    await hello;
    ws.send(frame);
    ws.send(new Uint8Array([1, 2, 3, 4])); // not an audio frame
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual([{ role: 'self', bytes: 3200 }]);
    ws.terminate();
  });

  it('ignores garbage frames', async () => {
    const ws = await app.injectWS('/ws');
    ws.send('not json');
    ws.send(JSON.stringify({ type: 'presence', isWearing: 'yes', source: 'device' }));
    await new Promise((r) => setTimeout(r, 50));
    ws.terminate();
  });
});

describe('Paystack webhook', () => {
  const post = (headers: Record<string, string>, body = charge) =>
    app.inject({
      method: 'POST',
      url: '/webhooks/paystack',
      headers: { 'content-type': 'application/json', ...headers },
      payload: body,
    });

  it('rejects unsigned and wrongly signed events', async () => {
    expect((await post({})).statusCode).toBe(401);
    expect((await post({ 'x-paystack-signature': 'a'.repeat(128) })).statusCode).toBe(401);
  });

  it('accepts a legacy x-paystack-signature over the raw body', async () => {
    const sig = createHmac('sha512', SK).update(charge).digest('hex');
    const r = await post({ 'x-paystack-signature': sig });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ stored: true });
  });

  it('accepts the new Paystack-Signature and refuses a tampered body', async () => {
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha512', WHSEC).update(`${t}.${charge}`).digest('hex');
    const header = { 'paystack-signature': `t=${t},v1=whk_test:${sig}` };
    expect((await post(header)).statusCode).toBe(200);
    expect((await post(header, charge.replace('25000000', '99000000'))).statusCode).toBe(401);
  });
});

describe('dev panel', () => {
  it('serves the panel and labels simulated signals', async () => {
    const r = await app.inject({ method: 'GET', url: '/dev' });
    expect(r.statusCode).toBe(200);
    expect(r.body.match(/SIMULATED SIGNAL/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it('sets the simulated wear signal', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/dev/state',
      headers: { 'content-type': 'application/json' },
      payload: '{"wearing":true}',
    });
    expect(r.json()).toMatchObject({ sim: { wearing: true } });
    expect(runtime.sim.wearing).toBe(true);
  });

  it('refuses anything that came through a proxy or from another machine', async () => {
    const viaProxy = await app.inject({
      method: 'POST',
      url: '/dev/trade/arm',
      headers: { 'x-forwarded-for': '203.0.113.9' },
    });
    expect(viaProxy.statusCode).toBe(404);
    const remote = await app.inject({ method: 'GET', url: '/dev', remoteAddress: '203.0.113.9' });
    expect(remote.statusCode).toBe(404);
    const sneaky = await app.inject({
      method: 'GET',
      url: '/DEV/state',
      headers: { forwarded: 'for=1.2.3.4' },
    });
    expect(sneaky.statusCode).toBe(404);
    // Local, direct requests still work.
    expect((await app.inject({ method: 'GET', url: '/dev/state' })).statusCode).toBe(200);
  });

  it('is absent when dev is off', async () => {
    const prod = await buildApp({ runtime, sockets: new Map(), dev: false });
    expect((await prod.inject({ method: 'GET', url: '/dev' })).statusCode).toBe(404);
    await prod.close();
  });
});

describe('GET /verify/:id (P1-4)', () => {
  it('valid receipt → 200; tampered signature → 409; unknown → 409; bad id → 400', async () => {
    const db = openDb(':memory:');
    const receipts = new ReceiptStore(
      db,
      Buffer.from('44'.repeat(32), 'hex'),
      generateKeyPairSync('ed25519').privateKey,
    );
    const sockets = new Map<string, WebSocket>();
    const rt = new GlayrRuntime({
      db,
      now: Date.now,
      notifier: { send: async () => {} },
      sendToGlasses: makeGlassesSender(sockets),
      trade: new TradeEngine(exchange, {
        heartbeatIntervalS: 30,
        windowS: 60,
        presenceTimeoutS: 15,
      }),
      truthSource: exchange,
      wallet: new MockWalletHistoryAdapter(),
      guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
    });
    const a = await buildApp({ runtime: rt, sockets, dev: false, receipts });
    const r = receipts.issue('sos', { evidence: 1 }, 1000);
    const ok = await a.inject({ method: 'GET', url: `/verify/${r.id}?sig=${r.signature}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ valid: true, kind: 'sos' });
    const bad = await a.inject({ method: 'GET', url: `/verify/${r.id}?sig=${'0'.repeat(64)}` });
    expect(bad.statusCode).toBe(409);
    expect((await a.inject({ method: 'GET', url: '/verify/999' })).statusCode).toBe(409);
    expect((await a.inject({ method: 'GET', url: '/verify/abc' })).statusCode).toBe(400);
    await a.close();
  });
});

describe('Mini App static files', () => {
  it('serves index and plain asset names only', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'glayr-miniapp-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<h1>Glayr</h1>');
    writeFileSync(join(dir, 'assets', 'index-abc.js'), 'console.log(1)');
    writeFileSync(join(dir, 'secret.txt'), 'nope');
    const a = await buildApp({ runtime, sockets: new Map(), dev: false, miniAppDir: dir });
    const idx = await a.inject({ method: 'GET', url: '/' });
    expect(idx.statusCode).toBe(200);
    expect(idx.headers['content-type']).toContain('text/html');
    const js = await a.inject({ method: 'GET', url: '/assets/index-abc.js' });
    expect(js.statusCode).toBe(200);
    expect(js.headers['content-type']).toContain('javascript');
    for (const bad of [
      '/assets/..%2Fsecret.txt',
      '/assets/secret.txt',
      '/assets/missing.js',
      '/secret.txt',
    ]) {
      expect((await a.inject({ method: 'GET', url: bad })).statusCode, bad).toBe(404);
    }
    await a.close();
  });
});
