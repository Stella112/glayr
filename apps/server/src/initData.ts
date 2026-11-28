/**
 * Telegram Mini App initData validation (CLAUDE.md P1-1).
 * VERIFIED: https://core.telegram.org/bots/webapps — "Validating data received via the Mini App":
 *   data_check_string = all received fields, sorted alphabetically, `key=<value>`, joined by "\n";
 *   secret_key = HMAC_SHA256(<bot_token>, "WebAppData")   (HMAC keyed with "WebAppData")
 *   valid if hex(HMAC_SHA256(data_check_string, secret_key)) == hash; also check auth_date.
 * `hash` itself is left out of the string. Whether `signature` belongs in it is not stated on the page; it is
 * kept in (it is a received field) and confirmed against a real initData (docs/UNVERIFIED.md).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface MiniAppUser {
  id: number;
  first_name?: string;
  username?: string;
}

export type InitDataResult =
  { ok: true; user: MiniAppUser; authDate: number } | { ok: false; reason: string };

export function initDataHash(fields: ReadonlyArray<[string, string]>, botToken: string): string {
  const dataCheckString = [...fields]
    .filter(([k]) => k !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  return createHmac('sha256', secret).update(dataCheckString).digest('hex');
}

/** `maxAgeS`: refuse initData older than this (the docs advise checking auth_date). */
export function validateInitData(
  initData: string,
  botToken: string,
  nowMs: number,
  maxAgeS = 24 * 3600,
): InitDataResult {
  if (typeof initData !== 'string' || initData.length === 0 || initData.length > 8192) {
    return { ok: false, reason: 'missing initData' };
  }
  const params = new URLSearchParams(initData);
  const fields = [...params.entries()];
  const keys = fields.map(([k]) => k);
  if (new Set(keys).size !== keys.length) return { ok: false, reason: 'duplicate field' };
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return { ok: false, reason: 'missing hash' };

  const expected = initDataHash(fields, botToken);
  if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(hash, 'hex'))) {
    return { ok: false, reason: 'bad hash' };
  }

  const authDate = Number(params.get('auth_date'));
  if (!Number.isInteger(authDate) || authDate <= 0)
    return { ok: false, reason: 'missing auth_date' };
  const ageS = nowMs / 1000 - authDate;
  if (ageS > maxAgeS) return { ok: false, reason: 'initData expired' };
  if (ageS < -300) return { ok: false, reason: 'auth_date in the future' };

  let user: unknown;
  try {
    user = JSON.parse(params.get('user') ?? '');
  } catch {
    return { ok: false, reason: 'missing user' };
  }
  const u = user as Partial<MiniAppUser> | null;
  if (!u || typeof u.id !== 'number' || !Number.isSafeInteger(u.id) || u.id <= 0) {
    return { ok: false, reason: 'missing user' };
  }
  return {
    ok: true,
    authDate,
    user: {
      id: u.id,
      ...(typeof u.first_name === 'string' ? { first_name: u.first_name } : {}),
      ...(typeof u.username === 'string' ? { username: u.username } : {}),
    },
  };
}
