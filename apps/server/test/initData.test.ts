import { describe, expect, it } from 'vitest';
import { initDataHash, validateInitData } from '../src/initData.ts';

// Synthetic token: never a real bot token.
const TOKEN = '123456789:TEST-not-a-real-token_abcdefghijklmnop';
const NOW = 1_800_000_000_000;
const AUTH = Math.floor(NOW / 1000) - 60;
const USER = JSON.stringify({ id: 1001, first_name: 'Test', username: 'test_user' });

function build(fields: Record<string, string>, token = TOKEN): string {
  const entries = Object.entries(fields);
  const hash = initDataHash(entries, token);
  const p = new URLSearchParams(entries);
  p.set('hash', hash);
  return p.toString();
}

const base = { auth_date: String(AUTH), query_id: 'AAH-test', user: USER };

describe('validateInitData (Telegram Mini Apps)', () => {
  it('accepts initData signed with the bot token and returns the user', () => {
    const r = validateInitData(build(base), TOKEN, NOW);
    expect(r).toEqual({
      ok: true,
      authDate: AUTH,
      user: { id: 1001, first_name: 'Test', username: 'test_user' },
    });
  });

  it('field order in the query string does not matter', () => {
    const s = build(base);
    const p = new URLSearchParams(s);
    const reversed = new URLSearchParams([...p.entries()].reverse()).toString();
    expect(validateInitData(reversed, TOKEN, NOW).ok).toBe(true);
  });

  it('a signature field is part of the signed data', () => {
    const r = validateInitData(build({ ...base, signature: 'c2lnbmF0dXJl' }), TOKEN, NOW);
    expect(r.ok).toBe(true);
  });

  it.each([
    ['another bot token', () => build(base, '999:other-token')],
    [
      'user id changed',
      () => build(base).replace(encodeURIComponent('"id":1001'), encodeURIComponent('"id":1002')),
    ],
    ['field added after signing', () => `${build(base)}&start_param=x`],
    ['hash removed', () => build(base).replace(/&?hash=[0-9a-f]+/, '')],
    ['hash not hex', () => build(base).replace(/hash=[0-9a-f]+/, 'hash=zz')],
    ['duplicate field', () => `${build(base)}&user=${encodeURIComponent(USER)}`],
    ['empty', () => ''],
  ])('rejects: %s', (_n, make) => {
    expect(validateInitData(make(), TOKEN, NOW).ok).toBe(false);
  });

  it('rejects stale and future auth_date', () => {
    const old = build({ ...base, auth_date: String(AUTH - 25 * 3600) });
    expect(validateInitData(old, TOKEN, NOW)).toEqual({ ok: false, reason: 'initData expired' });
    const future = build({ ...base, auth_date: String(AUTH + 3600) });
    expect(validateInitData(future, TOKEN, NOW)).toEqual({
      ok: false,
      reason: 'auth_date in the future',
    });
  });

  it('rejects a valid hash without a usable user', () => {
    const r = validateInitData(build({ auth_date: String(AUTH), user: '{"id":"x"}' }), TOKEN, NOW);
    expect(r).toEqual({ ok: false, reason: 'missing user' });
  });
});
