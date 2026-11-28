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
  scrypt,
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

/** Case, accents' width forms, punctuation and extra spaces are ignored ("Blue, mango." = "blue mango"). */
const norm = (w: string) =>
  w
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** "scrypt$<salt>$<hash>$<word count>" (the count lets speech matching check only runs of that length). */
export function hashCodeWord(word: string): string {
  const n = norm(word);
  const salt = randomBytes(16);
  const h = scryptSync(n, salt, 32);
  return `scrypt$${salt.toString('base64')}$${h.toString('base64')}$${n.split(' ').length}`;
}

function parseStored(stored: string | null | undefined) {
  const [kind, s, h, k] = (stored ?? '').split('$');
  if (kind !== 'scrypt' || !s || !h) return undefined;
  const want = Buffer.from(h, 'base64');
  if (want.length !== 32) return undefined;
  const words = Number(k);
  return {
    salt: Buffer.from(s, 'base64'),
    want,
    words: Number.isInteger(words) && words > 0 ? words : undefined,
  };
}

export function checkCodeWord(word: string, stored: string | null | undefined): boolean {
  const p = parseStored(stored);
  if (!p) return false;
  return timingSafeEqual(p.want, scryptSync(norm(word), p.salt, 32));
}

const scryptAsync = (data: string, salt: Buffer) =>
  new Promise<Buffer>((res, rej) => scrypt(data, salt, 32, (e, k) => (e ? rej(e) : res(k))));

/**
 * True when the code word occurs anywhere in a spoken transcript. Each run of words of the stored length is
 * hashed and compared (old hashes without a length try 1–4 words). Async so it never blocks the server.
 */
export async function codeWordSpoken(
  transcript: string,
  stored: string | null | undefined,
): Promise<boolean> {
  const p = parseStored(stored);
  if (!p) return false;
  const words = norm(transcript).split(' ').filter(Boolean).slice(0, 60);
  const sizes = p.words ? [p.words] : [1, 2, 3, 4];
  const tried = new Set<string>();
  for (const k of sizes) {
    for (let i = 0; i + k <= words.length; i++) {
      const run = words.slice(i, i + k).join(' ');
      if (tried.has(run)) continue;
      tried.add(run);
      if (timingSafeEqual(p.want, await scryptAsync(run, p.salt))) return true;
    }
  }
  return false;
}
