/**
 * Single-use authorization tokens. Each one is bound to an exact action and subject (for an order: side, size,
 * price and USD value; for a reply: the chat and a SHA-256 of the text) and expires. Consuming checks the
 * binding, the expiry and that it was never used; it can succeed only once (atomic UPDATE).
 * Only the SHA-256 of the token is stored.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { DB } from './db.ts';

export function ensureApprovalsSchema(db: DB): void {
  db.exec(`CREATE TABLE IF NOT EXISTS approvals (
  token_hash TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  binding TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) WITHOUT ROWID;`);
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export class Approvals {
  private readonly db: DB;
  constructor(db: DB) {
    this.db = db;
    ensureApprovalsSchema(db);
  }

  /** New token for exactly this action and binding, valid for ttlMs. */
  issue(action: string, binding: string, now: number, ttlMs: number): string {
    const token = randomBytes(16).toString('hex');
    this.db
      .prepare(
        'INSERT INTO approvals (token_hash, action, binding, expires_at) VALUES (?, ?, ?, ?)',
      )
      .run(sha(token), action, sha(binding), now + ttlMs);
    return token;
  }

  /** True once, for the same action and binding, before expiry. */
  consume(
    token: string,
    action: string,
    binding: string,
    now: number,
  ): { ok: true } | { ok: false; reason: 'UNKNOWN' | 'USED' | 'EXPIRED' | 'MISMATCH' } {
    const row = this.db
      .prepare(
        'SELECT action, binding, expires_at e, used_at u FROM approvals WHERE token_hash = ?',
      )
      .get(sha(token)) as
      { action: string; binding: string; e: number; u: number | null } | undefined;
    if (!row) return { ok: false, reason: 'UNKNOWN' };
    if (row.u !== null) return { ok: false, reason: 'USED' };
    if (row.action !== action || row.binding !== sha(binding))
      return { ok: false, reason: 'MISMATCH' };
    if (now > row.e) return { ok: false, reason: 'EXPIRED' };
    const r = this.db
      .prepare('UPDATE approvals SET used_at = ? WHERE token_hash = ? AND used_at IS NULL')
      .run(now, sha(token));
    return r.changes === 1 ? { ok: true } : { ok: false, reason: 'USED' };
  }
}

export const orderBinding = (side: string, sz: string, px: string, usd: number) =>
  `order:${side}:${sz}@${px}:${usd.toFixed(2)}`;
export const replyBinding = (connectionId: string, chatId: number, text: string) =>
  `reply:${connectionId}:${chatId}:${sha(text)}`;
