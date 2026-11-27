import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import { verifyLegacySignature, verifyPaystackSignature } from '../src/engines/paystackSig.ts';

// Synthetic test secrets only (not real keys).
const SECRET_KEY = 'sk_test_synthetic_not_a_real_key';
const SIGNING_SECRET = 'whsec_synthetic_not_a_real_secret';
const body = Buffer.from(
  JSON.stringify({ event: 'charge.success', data: { reference: 'ref_abc123', amount: 25000000 } }),
);

const legacySig = (b: Buffer, key = SECRET_KEY) =>
  createHmac('sha512', key).update(b).digest('hex');
const v1Sig = (t: number, b: Buffer, key = SIGNING_SECRET) =>
  createHmac('sha512', key).update(`${t}.`).update(b).digest('hex');

describe('verifyLegacySignature', () => {
  it('accepts a valid signature', () => {
    expect(verifyLegacySignature(body, legacySig(body), SECRET_KEY)).toBe(true);
  });
  it('rejects a tampered body', () => {
    const tampered = Buffer.from(body.toString().replace('25000000', '25000001'));
    expect(verifyLegacySignature(tampered, legacySig(body), SECRET_KEY)).toBe(false);
  });
  it('rejects the wrong secret', () => {
    expect(verifyLegacySignature(body, legacySig(body, 'sk_test_other'), SECRET_KEY)).toBe(false);
  });
  it('rejects missing, malformed or uppercase headers', () => {
    expect(verifyLegacySignature(body, undefined, SECRET_KEY)).toBe(false);
    expect(verifyLegacySignature(body, 'abc', SECRET_KEY)).toBe(false);
    expect(verifyLegacySignature(body, legacySig(body).toUpperCase(), SECRET_KEY)).toBe(false);
    expect(verifyLegacySignature(body, legacySig(body).slice(0, 127) + 'z', SECRET_KEY)).toBe(
      false,
    );
  });
  it('rejects an empty secret', () => {
    expect(verifyLegacySignature(body, legacySig(body, ''), '')).toBe(false);
  });
});

describe('verifyPaystackSignature', () => {
  const now = 1_795_000_000;

  it('accepts a valid signature', () => {
    const h = `t=${now},v1=key_1:${v1Sig(now, body)}`;
    expect(verifyPaystackSignature(body, h, SIGNING_SECRET, now)).toBe(true);
  });
  it('accepts within the 300 s window and ignores unknown fields', () => {
    const t = now - 300;
    const h = `t=${t}, v0=whatever, v1=key_1:${v1Sig(t, body)}`;
    expect(verifyPaystackSignature(body, h, SIGNING_SECRET, now)).toBe(true);
  });
  it('rejects a tampered body', () => {
    const h = `t=${now},v1=key_1:${v1Sig(now, body)}`;
    expect(
      verifyPaystackSignature(Buffer.concat([body, Buffer.from(' ')]), h, SIGNING_SECRET, now),
    ).toBe(false);
  });
  it('rejects the wrong secret, and the secret without its whsec_ prefix', () => {
    const h1 = `t=${now},v1=key_1:${v1Sig(now, body, 'whsec_other')}`;
    expect(verifyPaystackSignature(body, h1, SIGNING_SECRET, now)).toBe(false);
    const h2 = `t=${now},v1=key_1:${v1Sig(now, body, SIGNING_SECRET.replace('whsec_', ''))}`;
    expect(verifyPaystackSignature(body, h2, SIGNING_SECRET, now)).toBe(false);
  });
  it('rejects bad formats', () => {
    const sig = v1Sig(now, body);
    expect(verifyPaystackSignature(body, undefined, SIGNING_SECRET, now)).toBe(false);
    expect(verifyPaystackSignature(body, '', SIGNING_SECRET, now)).toBe(false);
    expect(verifyPaystackSignature(body, `v1=key_1:${sig}`, SIGNING_SECRET, now)).toBe(false); // no t
    expect(verifyPaystackSignature(body, `t=${now}`, SIGNING_SECRET, now)).toBe(false); // no v1
    expect(verifyPaystackSignature(body, `t=${now},v1=${sig}`, SIGNING_SECRET, now)).toBe(false); // no key id
    expect(verifyPaystackSignature(body, `t=abc,v1=key_1:${sig}`, SIGNING_SECRET, now)).toBe(false);
    expect(
      verifyPaystackSignature(body, `t=${now},v1=key_1:${sig.toUpperCase()}`, SIGNING_SECRET, now),
    ).toBe(false);
  });
  it('rejects an expired timestamp', () => {
    const t = now - 301;
    expect(
      verifyPaystackSignature(body, `t=${t},v1=key_1:${v1Sig(t, body)}`, SIGNING_SECRET, now),
    ).toBe(false);
  });
  it('rejects a future timestamp beyond the window', () => {
    const t = now + 301;
    expect(
      verifyPaystackSignature(body, `t=${t},v1=key_1:${v1Sig(t, body)}`, SIGNING_SECRET, now),
    ).toBe(false);
  });
  it('accepts when any one of several v1 signatures is valid', () => {
    const bad = v1Sig(now, body, 'whsec_rotated_old');
    const h = `t=${now},v1=key_old:${bad},v1=key_new:${v1Sig(now, body)}`;
    expect(verifyPaystackSignature(body, h, SIGNING_SECRET, now)).toBe(true);
  });
  it('splits the v1 value on its first colon only', () => {
    // key id "a" + signature "b:<hex>" is not valid hex, so it must be rejected.
    const h = `t=${now},v1=a:b:${v1Sig(now, body)}`;
    expect(verifyPaystackSignature(body, h, SIGNING_SECRET, now)).toBe(false);
  });
});
