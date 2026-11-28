/**
 * Signed receipts (CLAUDE.md P1-4): every away report, release, verdict, SOS and Meet result gets a receipt.
 * Each receipt carries:
 *   - a SHA-256 evidence hash of its canonical message,
 *   - an Ed25519 signature anyone can check with the public key at GET /receipts/public-key (no server secret),
 *   - an HMAC-SHA256 under RECEIPT_HMAC_KEY (server-side tamper check; CLAUDE.md P1-4).
 * Message signed: "glayr-receipt-v1\n<kind>\n<createdAt>\n<canonical JSON payload>".
 * VERIFIED: node:crypto createHmac / createHash / sign(null, …, ed25519) / verify / createPublicKey (Node built-ins).
 */
import {
  createHash,
  createHmac,
  createPublicKey,
  sign as edSign,
  timingSafeEqual,
  verify as edVerify,
  type KeyObject,
} from 'node:crypto';
import type { DB } from './db.ts';

export interface ReceiptBody {
  kind: string;
  createdAt: number;
  payload: unknown;
}

/** JSON with keys sorted at every level, so the same data always signs the same way. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v))
    return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/** The exact bytes every signature and the hash cover. */
export function receiptMessage(r: ReceiptBody): string {
  return `glayr-receipt-v1\n${r.kind}\n${r.createdAt}\n${canonicalJson(r.payload)}`;
}

export function signReceipt(key: Buffer, r: ReceiptBody): string {
  return createHmac('sha256', key).update(receiptMessage(r)).digest('hex');
}

export function verifySignature(key: Buffer, r: ReceiptBody, signature: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signReceipt(key, r), 'hex'), Buffer.from(signature, 'hex'));
}

/** SHA-256 evidence hash (hex). */
export function receiptDigest(r: ReceiptBody): string {
  return createHash('sha256').update(receiptMessage(r)).digest('hex');
}

/** Ed25519 over the receipt message, base64url. */
export function signReceiptEd25519(privateKey: KeyObject, r: ReceiptBody): string {
  return edSign(null, Buffer.from(receiptMessage(r)), privateKey).toString('base64url');
}

/** Independent check: needs only the public key (PEM or KeyObject). */
export function verifyReceiptEd25519(
  publicKey: KeyObject | string,
  r: ReceiptBody,
  sig: string,
): boolean {
  try {
    const key = typeof publicKey === 'string' ? createPublicKey(publicKey) : publicKey;
    return edVerify(null, Buffer.from(receiptMessage(r)), key, Buffer.from(sig, 'base64url'));
  } catch {
    return false;
  }
}

export interface IssuedReceipt {
  id: number;
  kind: string;
  signature: string;
  createdAt: number;
  sha256: string;
  ed25519: string;
}

export type VerifyResult =
  | {
      valid: true;
      id: number;
      kind: string;
      createdAt: number;
      payload: unknown;
      sha256: string;
      ed25519: string;
      publicKeyPem: string;
    }
  | { valid: false; reason: string };

export class ReceiptStore {
  private readonly db: DB;
  private readonly key: Buffer;
  private readonly edKey: KeyObject;
  readonly publicKeyPem: string;

  constructor(db: DB, key: Buffer, ed25519PrivateKey: KeyObject) {
    if (ed25519PrivateKey.asymmetricKeyType !== 'ed25519') {
      throw new Error('receipt signing key must be Ed25519');
    }
    this.db = db;
    this.key = key;
    this.edKey = ed25519PrivateKey;
    this.publicKeyPem = createPublicKey(ed25519PrivateKey)
      .export({ type: 'spki', format: 'pem' })
      .toString();
    const cols = db.prepare('PRAGMA table_info(receipts)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'ed25519_sig')) {
      db.exec('ALTER TABLE receipts ADD COLUMN ed25519_sig TEXT');
    }
  }

  /** Payloads must already be masked: no full names, keys or tokens (CLAUDE.md §1.4). */
  issue(kind: string, payload: unknown, now: number, userId?: number): IssuedReceipt {
    // Sign exactly what is stored (canonical JSON round-trip drops undefined, normalises numbers).
    const stored = canonicalJson(payload);
    const body: ReceiptBody = { kind, createdAt: now, payload: JSON.parse(stored) as unknown };
    const signature = signReceipt(this.key, body);
    const ed25519 = signReceiptEd25519(this.edKey, body);
    const r = this.db
      .prepare(
        'INSERT INTO receipts (user_id, kind, payload_json, signature, ed25519_sig, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(userId ?? null, kind, stored, signature, ed25519, now);
    return {
      id: Number(r.lastInsertRowid),
      kind,
      signature,
      createdAt: now,
      sha256: receiptDigest(body),
      ed25519,
    };
  }

  /** With `signature`: also checks it is the HMAC this receipt was issued with. */
  verify(id: number, signature?: string): VerifyResult {
    const row = this.db
      .prepare(
        'SELECT kind, payload_json p, signature s, ed25519_sig e, created_at t FROM receipts WHERE id = ?',
      )
      .get(id) as { kind: string; p: string; s: string; e: string | null; t: number } | undefined;
    if (!row) return { valid: false, reason: 'no such receipt' };
    let payload: unknown;
    try {
      payload = JSON.parse(row.p);
    } catch {
      return { valid: false, reason: 'receipt was altered' };
    }
    const body = { kind: row.kind, createdAt: row.t, payload };
    if (!verifySignature(this.key, body, row.s))
      return { valid: false, reason: 'receipt was altered' };
    if (!row.e || !verifyReceiptEd25519(this.publicKeyPem, body, row.e)) {
      return { valid: false, reason: 'receipt was altered' };
    }
    if (signature !== undefined && !verifySignature(this.key, body, signature)) {
      return { valid: false, reason: 'signature does not match' };
    }
    return {
      valid: true,
      id,
      kind: row.kind,
      createdAt: row.t,
      payload,
      sha256: receiptDigest(body),
      ed25519: row.e,
      publicKeyPem: this.publicKeyPem,
    };
  }

  telegramLine(r: IssuedReceipt, publicBaseUrl: string): string {
    return `🧾 Receipt #${r.id} · SHA-256 ${r.sha256.slice(0, 12)}… · Ed25519 signed · verify: ${publicBaseUrl}/verify/${r.id}?sig=${r.signature}`;
  }
}
