/**
 * Signed receipts (CLAUDE.md P1-4): every away report, release, verdict and SOS gets a receipt signed with
 * HMAC-SHA256 under RECEIPT_HMAC_KEY. The Telegram message carries the id and signature; `GET /verify/:id?sig=`
 * recomputes the HMAC over the stored record, so an edited message or an edited database row both fail.
 * VERIFIED: node:crypto createHmac('sha256') / timingSafeEqual (Node built-ins).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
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

export function signReceipt(key: Buffer, r: ReceiptBody): string {
  return createHmac('sha256', key)
    .update(`glayr-receipt-v1\n${r.kind}\n${r.createdAt}\n${canonicalJson(r.payload)}`)
    .digest('hex');
}

export function verifySignature(key: Buffer, r: ReceiptBody, signature: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signReceipt(key, r), 'hex'), Buffer.from(signature, 'hex'));
}

export interface IssuedReceipt {
  id: number;
  kind: string;
  signature: string;
  createdAt: number;
}

export type VerifyResult =
  | { valid: true; id: number; kind: string; createdAt: number; payload: unknown }
  | { valid: false; reason: string };

export class ReceiptStore {
  private readonly db: DB;
  private readonly key: Buffer;

  constructor(db: DB, key: Buffer) {
    this.db = db;
    this.key = key;
  }

  /** Payloads must already be masked: no full names, keys or tokens (CLAUDE.md §1.4). */
  issue(kind: string, payload: unknown, now: number, userId?: number): IssuedReceipt {
    const signature = signReceipt(this.key, { kind, createdAt: now, payload });
    const r = this.db
      .prepare(
        'INSERT INTO receipts (user_id, kind, payload_json, signature, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(userId ?? null, kind, canonicalJson(payload), signature, now);
    return { id: Number(r.lastInsertRowid), kind, signature, createdAt: now };
  }

  /** With `signature`: also checks it is the one this receipt was issued with. */
  verify(id: number, signature?: string): VerifyResult {
    const row = this.db
      .prepare('SELECT kind, payload_json p, signature s, created_at t FROM receipts WHERE id = ?')
      .get(id) as { kind: string; p: string; s: string; t: number } | undefined;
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
    if (signature !== undefined && !verifySignature(this.key, body, signature)) {
      return { valid: false, reason: 'signature does not match' };
    }
    return { valid: true, id, kind: row.kind, createdAt: row.t, payload };
  }

  telegramLine(r: IssuedReceipt, publicBaseUrl: string): string {
    return `🧾 Receipt #${r.id} · HMAC ${r.signature.slice(0, 12)}… · verify: ${publicBaseUrl}/verify/${r.id}?sig=${r.signature}`;
  }
}
