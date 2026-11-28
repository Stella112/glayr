import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { openDb, type DB } from '../src/db.ts';
import { initDataHash } from '../src/initData.ts';
import { registerMiniAppApi } from '../src/miniappApi.ts';
import { checkCodeWord, open } from '../src/secretBox.ts';

const TOKEN = '123456789:TEST-not-a-real-token_abcdefghijklmnop';
const NOW = 1_800_000_000_000;
const MASTER = new Uint8Array(32).fill(9);
const TG = 1001;

function initData(id = TG, token = TOKEN): string {
  const fields: Array<[string, string]> = [
    ['auth_date', String(Math.floor(NOW / 1000) - 30)],
    ['user', JSON.stringify({ id, first_name: 'Test' })],
  ];
  const p = new URLSearchParams(fields);
  p.set('hash', initDataHash(fields, token));
  return p.toString();
}

let app: FastifyInstance;
let db: DB;
let paired: Array<[number, string]>;
let okxPerms: string[] | 'error';

beforeEach(async () => {
  db = openDb(':memory:');
  paired = [];
  okxPerms = ['read_only', 'trade'];
  app = Fastify();
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_r, b, done) =>
    done(null, b),
  );
  registerMiniAppApi(app, {
    db,
    botToken: TOKEN,
    masterKey: MASTER,
    now: () => NOW,
    pair: (tg, code) => {
      paired.push([tg, code]);
      return code === '123456' ? { ok: true } : { ok: false, reason: 'Code not found or expired.' };
    },
    checkOkxKey: async () => {
      if (okxPerms === 'error') return { ok: false, reason: 'OKX rejected the key' };
      if (okxPerms.some((p) => /withdraw/.test(p)))
        return { ok: false, reason: 'Key can withdraw: refused' };
      return { ok: true, perms: okxPerms };
    },
  });
  await app.ready();
});
afterEach(async () => app.close());

const call = (
  method: 'GET' | 'POST',
  url: string,
  payload?: unknown,
  auth: string | null = initData(),
) =>
  app.inject({
    method,
    url,
    headers: {
      ...(auth !== null ? { authorization: `tma ${auth}` } : {}),
      ...(payload ? { 'content-type': 'application/json' } : {}),
    },
    ...(payload ? { payload: JSON.stringify(payload) } : {}),
  });

describe('Mini App API auth', () => {
  it.each([
    ['no header', null],
    ['forged initData (other bot token)', initData(TG, '999:other')],
    ['garbage', 'hash=abc'],
  ])('rejects %s with 401 and audits it', async (_n, auth) => {
    const r = await call('GET', '/api/me', undefined, auth);
    expect(r.statusCode).toBe(401);
    const a = db.prepare("SELECT action FROM audit WHERE action = 'AUTH_REJECTED'").get();
    expect(a).toBeTruthy();
  });
});

describe('Mini App setup flow', () => {
  it('fresh user: status, pair, OKX key, code word', async () => {
    expect((await call('GET', '/api/me')).json()).toEqual({
      paired: false,
      hasTrustedContact: false,
      hasCodeWord: false,
      okxKey: null,
    });

    expect((await call('POST', '/api/pair', { code: '000000' })).statusCode).toBe(400);
    expect((await call('POST', '/api/pair', { code: '123 456' })).json()).toEqual({ ok: true });
    expect(paired.at(-1)).toEqual([TG, '123456']);

    const k = await call('POST', '/api/keys/okx', {
      apiKey: 'k-1',
      secret: 's-1',
      passphrase: 'p#1',
    });
    expect(k.json()).toEqual({ ok: true, perms: ['read_only', 'trade'] });
    const row = db.prepare('SELECT user_id u, enc_blob b FROM exchange_keys').get() as {
      u: number;
      b: string;
    };
    expect(row.b).not.toContain('s-1');
    expect(JSON.parse(open(MASTER, row.b, `user:${row.u}:okx-demo`))).toEqual({
      apiKey: 'k-1',
      secret: 's-1',
      passphrase: 'p#1',
    });
    // Secrets are never returned or audited.
    expect(JSON.stringify(db.prepare('SELECT details_json FROM audit').all())).not.toContain('s-1');

    expect((await call('POST', '/api/codeword', { word: 'ab' })).statusCode).toBe(400);
    expect((await call('POST', '/api/codeword', { word: 'Blue Mango' })).json()).toEqual({
      ok: true,
    });
    const w = db.prepare('SELECT code_word_hash h FROM users').get() as { h: string };
    expect(checkCodeWord('blue mango', w.h)).toBe(true);

    expect((await call('GET', '/api/me')).json()).toMatchObject({
      hasCodeWord: true,
      okxKey: { perms: ['read_only', 'trade'] },
    });
  });

  it('a key with withdraw permission is refused and not stored', async () => {
    okxPerms = ['read_only', 'trade', 'withdraw'];
    const r = await call('POST', '/api/keys/okx', { apiKey: 'k', secret: 's', passphrase: 'p' });
    expect(r.statusCode).toBe(400);
    expect(db.prepare('SELECT COUNT(*) n FROM exchange_keys').get()).toEqual({ n: 0 });
  });

  it('missing key fields are refused before calling OKX', async () => {
    const r = await call('POST', '/api/keys/okx', { apiKey: 'k', secret: '' });
    expect(r.statusCode).toBe(400);
  });
});

describe('Mini App control centre (owner only)', () => {
  let app2: FastifyInstance;
  let policy = { maxSessionMin: 120, maxOpenOrders: 10, bigOrderUsd: 500, eventAutoPause: true };
  let keyChanges: Array<unknown>;
  let unpaired: number[];
  beforeEach(async () => {
    keyChanges = [];
    unpaired = [];
    policy = { maxSessionMin: 120, maxOpenOrders: 10, bigOrderUsd: 500, eventAutoPause: true };
    app2 = Fastify();
    app2.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_r, b, done) =>
      done(null, b),
    );
    registerMiniAppApi(app2, {
      db,
      botToken: TOKEN,
      masterKey: MASTER,
      now: () => NOW,
      pair: () => ({ ok: true }),
      checkOkxKey: async () => ({ ok: true, perms: ['read_only', 'trade'] }),
      isOwner: (tg) => tg === TG,
      onOkxKeyChanged: (c) => void keyChanges.push(c),
      policy: { get: () => policy, set: (p) => void (policy = p) },
      unpair: async (tg) => {
        unpaired.push(tg);
        return 'Glasses unpaired.';
      },
      publicBaseUrl: 'https://glayr.test',
    });
    await app2.ready();
  });
  afterEach(async () => app2.close());
  const go = (method: 'GET' | 'POST', url: string, payload?: unknown, who = TG) =>
    app2.inject({
      method,
      url,
      headers: {
        authorization: `tma ${initData(who)}`,
        ...(payload ? { 'content-type': 'application/json' } : {}),
      },
      ...(payload ? { payload: JSON.stringify(payload) } : {}),
    });

  it('another Telegram user gets 403 on every control-centre route', async () => {
    for (const [m, u] of [
      ['GET', '/api/policy'],
      ['GET', '/api/receipts'],
      ['GET', '/api/warnings'],
      ['POST', '/api/revoke'],
    ] as const) {
      expect((await go(m, u, m === 'POST' ? { what: 'okx' } : undefined, 4242)).statusCode).toBe(
        403,
      );
    }
  });

  it('policy: read, validate, save', async () => {
    expect((await go('GET', '/api/policy')).json()).toEqual(policy);
    expect(
      (await go('POST', '/api/policy', { maxSessionMin: 2, maxOpenOrders: 5, bigOrderUsd: 100 }))
        .statusCode,
    ).toBe(400);
    const ok = await go('POST', '/api/policy', {
      maxSessionMin: 30,
      maxOpenOrders: 3,
      bigOrderUsd: 250,
    });
    expect(ok.json()).toMatchObject({ ok: true });
    expect(policy).toEqual({
      maxSessionMin: 30,
      maxOpenOrders: 3,
      bigOrderUsd: 250,
      eventAutoPause: true,
    });
  });

  it('saving and revoking the OKX key notifies the server both times', async () => {
    await go('POST', '/api/keys/okx', { apiKey: 'k', secret: 's', passphrase: 'p' });
    expect(keyChanges).toEqual([{ apiKey: 'k', secret: 's', passphrase: 'p' }]);
    expect((await go('POST', '/api/revoke', { what: 'okx' })).json()).toMatchObject({ ok: true });
    expect(keyChanges.at(-1)).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) n FROM exchange_keys').get()).toEqual({ n: 0 });
  });

  it('revoke code word, contact and pairing', async () => {
    await go('POST', '/api/codeword', { word: 'blue mango' });
    await go('POST', '/api/revoke', { what: 'codeword' });
    expect(db.prepare('SELECT code_word_hash h FROM users').get()).toEqual({ h: null });
    expect((await go('POST', '/api/revoke', { what: 'contact' })).statusCode).toBe(200);
    expect((await go('POST', '/api/revoke', { what: 'pairing' })).json()).toMatchObject({
      message: 'Glasses unpaired.',
    });
    expect(unpaired).toEqual([TG]);
    expect((await go('POST', '/api/revoke', { what: 'everything' })).statusCode).toBe(400);
  });
});

describe('Mini App settings (payment verification, confirmations, voice, chats)', () => {
  it('validates, saves and reports Chat Automation status; other users get 403', async () => {
    let saved: unknown;
    const a = Fastify();
    a.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_r, b, done) =>
      done(null, b),
    );
    registerMiniAppApi(a, {
      db,
      botToken: TOKEN,
      masterKey: MASTER,
      now: () => NOW,
      pair: () => ({ ok: true }),
      checkOkxKey: async () => ({ ok: true, perms: [] }),
      isOwner: (tg) => tg === TG,
      prefs: {
        get: () => ({
          nameThreshold: 0.85,
          payWindowMin: 15,
          holdSeconds: 1.5,
          voiceSos: true,
          screeningPaused: false,
        }),
        set: (p) => void (saved = p),
      },
    });
    await a.ready();
    const go = (method: 'GET' | 'POST', payload?: unknown, who = TG) =>
      a.inject({
        method,
        url: '/api/settings',
        headers: {
          authorization: `tma ${initData(who)}`,
          ...(payload ? { 'content-type': 'application/json' } : {}),
        },
        ...(payload ? { payload: JSON.stringify(payload) } : {}),
      });
    expect((await go('GET')).json()).toMatchObject({
      chatAutomation: { connected: false, chatsScreened: 0 },
    });
    expect((await go('GET', undefined, 4242)).statusCode).toBe(403);
    expect(
      (await go('POST', { nameThreshold: 0.5, payWindowMin: 15, holdSeconds: 1.5 })).statusCode,
    ).toBe(400);
    const ok = await go('POST', {
      nameThreshold: 0.9,
      payWindowMin: 30,
      holdSeconds: 2,
      voiceSos: false,
      screeningPaused: true,
    });
    expect(ok.statusCode).toBe(200);
    expect(saved).toEqual({
      nameThreshold: 0.9,
      payWindowMin: 30,
      holdSeconds: 2,
      voiceSos: false,
      screeningPaused: true,
    });
    await a.close();
  });
});
