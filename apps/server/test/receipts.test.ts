import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../src/db.ts';
import {
  ReceiptStore,
  canonicalJson,
  signReceipt,
  verifyReceiptEd25519,
  verifySignature,
} from '../src/receipts.ts';

const KEY = Buffer.from('11'.repeat(32), 'hex');
const OTHER = Buffer.from('22'.repeat(32), 'hex');
const ED = generateKeyPairSync('ed25519').privateKey;

describe('canonicalJson', () => {
  it('sorts keys at every level, so key order never changes the signature', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: 'x' } })).toBe(
      '{"a":{"c":"x","d":[2,{"y":2,"z":1}]},"b":1}',
    );
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
  it('drops undefined like JSON does', () => {
    expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}');
  });
});

describe('signReceipt / verifySignature', () => {
  const r = {
    kind: 'release',
    createdAt: 1_795_800_000_000,
    payload: { order: 'MOCK-1', verdict: 'PAID_MATCH' },
  };
  it('is a 64-hex HMAC-SHA256 that verifies with the same key', () => {
    const sig = signReceipt(KEY, r);
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(verifySignature(KEY, r, sig)).toBe(true);
  });
  it('fails with another key', () => {
    expect(verifySignature(OTHER, r, signReceipt(KEY, r))).toBe(false);
  });
  it.each([
    ['payload changed', { ...r, payload: { ...r.payload, verdict: 'NO_CREDIT' } }],
    ['kind changed', { ...r, kind: 'verdict' }],
    ['time changed', { ...r, createdAt: r.createdAt + 1 }],
  ])('tampering fails: %s', (_n, t) => {
    expect(verifySignature(KEY, t, signReceipt(KEY, r))).toBe(false);
  });
  it('rejects malformed signatures without throwing', () => {
    expect(verifySignature(KEY, r, 'abc')).toBe(false);
    expect(verifySignature(KEY, r, 'z'.repeat(64))).toBe(false);
  });
});

describe('ReceiptStore', () => {
  let db: DB;
  let store: ReceiptStore;
  beforeEach(() => {
    db = openDb(':memory:');
    store = new ReceiptStore(db, KEY, ED);
  });

  it('issues, stores and verifies a receipt by id and signature', () => {
    const r = store.issue('sos', { evidence: 3 }, 1000);
    expect(store.verify(r.id, r.signature)).toMatchObject({
      valid: true,
      kind: 'sos',
      payload: { evidence: 3 },
    });
  });

  it('a wrong signature for a real id fails', () => {
    const r = store.issue('sos', { evidence: 3 }, 1000);
    const flipped = (r.signature[0] === 'a' ? 'b' : 'a') + r.signature.slice(1);
    expect(store.verify(r.id, flipped)).toMatchObject({
      valid: false,
      reason: 'signature does not match',
    });
  });

  it('a payload edited in the database fails', () => {
    const r = store.issue('release', { order: 'MOCK-1', verdict: 'NO_CREDIT' }, 1000);
    db.prepare('UPDATE receipts SET payload_json = ? WHERE id = ?').run(
      JSON.stringify({ order: 'MOCK-1', verdict: 'PAID_MATCH' }),
      r.id,
    );
    expect(store.verify(r.id, r.signature)).toMatchObject({
      valid: false,
      reason: 'receipt was altered',
    });
    expect(store.verify(r.id)).toMatchObject({ valid: false, reason: 'receipt was altered' });
  });

  it('unknown id fails', () => {
    expect(store.verify(999, 'a'.repeat(64))).toEqual({ valid: false, reason: 'no such receipt' });
  });

  it('telegram line carries the id, a short signature and the verify link', () => {
    const r = store.issue('verdict', { v: 1 }, 1000);
    const line = store.telegramLine(r, 'http://127.0.0.1:8787');
    expect(line).toContain(`Receipt #${r.id}`);
    expect(line).toContain(r.signature.slice(0, 12));
    expect(line).toContain(`http://127.0.0.1:8787/verify/${r.id}?sig=${r.signature}`);
  });
});

describe('Ed25519 receipts (independently verifiable)', () => {
  it('verifies with only the public key; any change fails', () => {
    const db = openDb(':memory:');
    const store = new ReceiptStore(db, KEY, ED);
    const r = store.issue('release', { order: 'MOCK-1', verdict: 'PAID_MATCH' }, 1000);
    const v = store.verify(r.id);
    if (!v.valid) throw new Error('should be valid');
    expect(v.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(v.sha256).toBe(r.sha256);
    const body = { kind: v.kind, createdAt: v.createdAt, payload: v.payload };
    // A third party: public key PEM from the server, nothing else.
    expect(verifyReceiptEd25519(v.publicKeyPem, body, v.ed25519)).toBe(true);
    expect(
      verifyReceiptEd25519(
        v.publicKeyPem,
        { ...body, payload: { order: 'MOCK-1', verdict: 'NO_CREDIT' } },
        v.ed25519,
      ),
    ).toBe(false);
    expect(
      verifyReceiptEd25519(
        v.publicKeyPem,
        body,
        v.ed25519.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')),
      ),
    ).toBe(false);
    const other = generateKeyPairSync('ed25519')
      .publicKey.export({ type: 'spki', format: 'pem' })
      .toString();
    expect(verifyReceiptEd25519(other, body, v.ed25519)).toBe(false);
  });

  it('a row whose Ed25519 signature was removed fails verification', () => {
    const db = openDb(':memory:');
    const store = new ReceiptStore(db, KEY, ED);
    const r = store.issue('sos', { evidence: 1 }, 1);
    db.prepare('UPDATE receipts SET ed25519_sig = NULL WHERE id = ?').run(r.id);
    expect(store.verify(r.id)).toEqual({ valid: false, reason: 'receipt was altered' });
  });

  it('refuses a non-Ed25519 signing key', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey;
    expect(() => new ReceiptStore(openDb(':memory:'), KEY, rsa)).toThrow();
  });
});
