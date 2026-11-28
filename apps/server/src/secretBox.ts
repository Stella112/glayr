/**
 * Secrets at rest (CLAUDE.md §1.4): exchange keys from the Mini App are encrypted with AES-256-GCM under
 * MASTER_KEY; the SOS code word is stored only as a salted scrypt hash.
 * VERIFIED: node:crypto createCipheriv('aes-256-gcm') / getAuthTag / setAuthTag, scryptSync, randomBytes,
 * timingSafeEqual (Node built-ins).
 */
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

const VERSION = 'v1';

/** Returns "v1:<base64 iv|tag|ciphertext>". `aad` binds the blob to its owner (e.g. "user:5:okx"). */
export function seal(masterKey: Uint8Array, plaintext: string, aad: string): string {
  if (masterKey.length !== 32) throw new Error('master key must be 32 bytes');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', masterKey, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return `${VERSION}:${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')}`;
}

/** Throws if the blob was changed, moved to another owner (aad), or sealed under another key. */
export function open(masterKey: Uint8Array, blob: string, aad: string): string {
  const [v, b64] = blob.split(':');
  if (v !== VERSION || !b64) throw new Error('unknown secret format');
  const raw = Buffer.from(b64, 'base64');
  if (raw.length < 12 + 16) throw new Error('secret too short');
  const d = createDecipheriv('aes-256-gcm', masterKey, raw.subarray(0, 12));
  d.setAAD(Buffer.from(aad, 'utf8'));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

const norm = (w: string) => w.normalize('NFKC').trim().toLowerCase();

export function hashCodeWord(word: string): string {
  const salt = randomBytes(16);
  const h = scryptSync(norm(word), salt, 32);
  return `scrypt$${salt.toString('base64')}$${h.toString('base64')}`;
}

export function checkCodeWord(word: string, stored: string | null | undefined): boolean {
  const [kind, s, h] = (stored ?? '').split('$');
  if (kind !== 'scrypt' || !s || !h) return false;
  const want = Buffer.from(h, 'base64');
  const got = scryptSync(norm(word), Buffer.from(s, 'base64'), want.length);
  return want.length === 32 && timingSafeEqual(want, got);
}
