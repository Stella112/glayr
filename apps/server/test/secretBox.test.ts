import { describe, expect, it } from 'vitest';
import { checkCodeWord, codeWordSpoken, hashCodeWord, open, seal } from '../src/secretBox.ts';

const K = new Uint8Array(32).fill(7);
const K2 = new Uint8Array(32).fill(8);

describe('seal / open (AES-256-GCM)', () => {
  const secret = JSON.stringify({ apiKey: 'demo-key', secret: 'demo-secret', passphrase: 'pa#ss' });

  it('round-trips and never contains the plaintext', () => {
    const blob = seal(K, secret, 'user:1:okx');
    expect(blob.startsWith('v1:')).toBe(true);
    expect(blob).not.toContain('demo-secret');
    expect(open(K, blob, 'user:1:okx')).toBe(secret);
  });

  it('uses a fresh IV each time', () => {
    expect(seal(K, secret, 'a')).not.toBe(seal(K, secret, 'a'));
  });

  it.each([
    ['another master key', (b: string) => open(K2, b, 'user:1:okx')],
    ['another owner (aad)', (b: string) => open(K, b, 'user:2:okx')],
    [
      'one byte changed',
      (b: string) => {
        const raw = Buffer.from(b.slice(3), 'base64');
        raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 1;
        return open(K, `v1:${raw.toString('base64')}`, 'user:1:okx');
      },
    ],
    ['unknown format', () => open(K, 'v0:abc', 'user:1:okx')],
  ])('refuses %s', (_n, f) => {
    const blob = seal(K, secret, 'user:1:okx');
    expect(() => f(blob)).toThrow();
  });

  it('refuses a short master key', () => {
    expect(() => seal(new Uint8Array(16), 'x', 'a')).toThrow();
  });
});

describe('code word hash', () => {
  it('matches the same word (case and spaces ignored), not others', () => {
    const h = hashCodeWord('Blue Mango');
    expect(h).not.toContain('Mango');
    expect(checkCodeWord('blue mango', h)).toBe(true);
    expect(checkCodeWord('  BLUE MANGO ', h)).toBe(true);
    expect(checkCodeWord('blue mangoes', h)).toBe(false);
  });
  it('is salted', () => {
    expect(hashCodeWord('x')).not.toBe(hashCodeWord('x'));
  });
  it('rejects empty or malformed stored values', () => {
    expect(checkCodeWord('x', null)).toBe(false);
    expect(checkCodeWord('x', 'plain$x')).toBe(false);
  });
});

describe('code word in speech', () => {
  it('finds the word inside a sentence, ignoring case and punctuation', async () => {
    const h = hashCodeWord('Blue Mango');
    expect(h.split('$')[3]).toBe('2');
    expect(await codeWordSpoken('Okay, so... BLUE mango! Please call me.', h)).toBe(true);
    expect(await codeWordSpoken('the blue car and a mango', h)).toBe(false);
    expect(await codeWordSpoken('', h)).toBe(false);
  });
  it('still matches hashes saved before the word count existed (tries 1–4 words)', async () => {
    const old = hashCodeWord('sunflower').split('$').slice(0, 3).join('$');
    expect(await codeWordSpoken('i really love sunflower seeds', old)).toBe(true);
    expect(checkCodeWord('Sunflower.', old)).toBe(true);
  });
  it('no stored word → never matches', async () => {
    expect(await codeWordSpoken('anything', null)).toBe(false);
  });
});
