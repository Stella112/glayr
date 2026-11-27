/**
 * SQLite store (CLAUDE.md §8) via better-sqlite3.
 * VERIFIED: node_modules/@types/better-sqlite3/index.d.ts — Database(filename), exec, prepare().run/get/all,
 *   transaction(), pragma().
 */
import Database from 'better-sqlite3';
import type { CreditLedger } from './engines/release.ts';

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  tg_user_id INTEGER UNIQUE NOT NULL,
  trusted_contact_tg_id INTEGER,
  code_word_hash TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  glasses_session_id TEXT UNIQUE NOT NULL,
  pair_code TEXT,
  pair_code_expires_at INTEGER,
  paired_at INTEGER,
  last_presence_at INTEGER,
  is_wearing INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS exchange_keys (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  exchange TEXT NOT NULL,
  enc_blob TEXT NOT NULL,
  perms_checked TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS trade_state (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  state TEXT NOT NULL,
  exchange TEXT NOT NULL,
  last_heartbeat_at INTEGER,
  window_s INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders_snapshot (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  exchange TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  taken_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS credits (
  id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL,
  reference TEXT UNIQUE NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_name_is_mock INTEGER NOT NULL DEFAULT 0,
  narration TEXT,
  received_at INTEGER NOT NULL,
  consumed_by_order TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS p2p_orders (
  id INTEGER PRIMARY KEY,
  external_id TEXT UNIQUE NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  buyer_real_name TEXT NOT NULL,
  status INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS verdicts (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  result TEXT NOT NULL,
  reasons_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  chat_id TEXT,
  message_id TEXT,
  masked_text TEXT NOT NULL,
  deleted_by_sender INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  signature TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  details_json TEXT NOT NULL
);
`;

export function openDb(filename = 'glayr.sqlite'): DB {
  const db = new Database(filename);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}

/** Every server decision is logged here (CLAUDE.md §5). Never pass secrets or full message bodies. */
export function audit(
  db: DB,
  actor: string,
  action: string,
  details: unknown,
  now = Date.now(),
): void {
  db.prepare('INSERT INTO audit (ts, actor, action, details_json) VALUES (?, ?, ?, ?)').run(
    now,
    actor,
    action,
    JSON.stringify(details ?? {}),
  );
}

export function upsertUser(db: DB, tgUserId: number, now = Date.now()): number {
  db.prepare('INSERT OR IGNORE INTO users (tg_user_id, created_at) VALUES (?, ?)').run(
    tgUserId,
    now,
  );
  return (db.prepare('SELECT id FROM users WHERE tg_user_id = ?').get(tgUserId) as { id: number })
    .id;
}

export function setTrustedContact(db: DB, tgUserId: number, contactTgId: number): void {
  db.prepare('UPDATE users SET trusted_contact_tg_id = ? WHERE tg_user_id = ?').run(
    contactTgId,
    tgUserId,
  );
}

export interface StoredCredit {
  provider: 'paystack';
  reference: string;
  amountMinor: number;
  currency: string;
  senderName: string;
  senderNameIsMock: boolean;
  narration?: string;
  receivedAt: number;
}

/** Insert a credit once per reference. Returns false if the reference already exists. */
export function insertCredit(db: DB, c: StoredCredit): boolean {
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO credits (provider, reference, amount_minor, currency, sender_name, sender_name_is_mock, narration, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      c.provider,
      c.reference,
      c.amountMinor,
      c.currency,
      c.senderName,
      c.senderNameIsMock ? 1 : 0,
      c.narration ?? null,
      c.receivedAt,
    );
  return r.changes === 1;
}

export function listCredits(db: DB): StoredCredit[] {
  const rows = db.prepare('SELECT * FROM credits ORDER BY received_at').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    provider: 'paystack',
    reference: String(r.reference),
    amountMinor: Number(r.amount_minor),
    currency: String(r.currency),
    senderName: String(r.sender_name),
    senderNameIsMock: r.sender_name_is_mock === 1,
    ...(r.narration ? { narration: String(r.narration) } : {}),
    receivedAt: Number(r.received_at),
  }));
}

/**
 * One credit → one order. The UNIQUE constraint on consumed_by_order plus the WHERE clause make a double
 * release impossible even under concurrent requests.
 */
export function consumeCredit(db: DB, reference: string, orderExternalId: string): boolean {
  const r = db
    .prepare(
      'UPDATE credits SET consumed_by_order = ? WHERE reference = ? AND consumed_by_order IS NULL',
    )
    .run(orderExternalId, reference);
  return r.changes === 1;
}

/** CreditLedger for the Release matcher, backed by the credits table. */
export function dbLedger(db: DB): CreditLedger {
  return {
    consumedBy(reference) {
      const row = db
        .prepare('SELECT consumed_by_order FROM credits WHERE reference = ?')
        .get(reference) as { consumed_by_order: string | null } | undefined;
      return row?.consumed_by_order ?? undefined;
    },
    narrationSeen(narration) {
      const row = db
        .prepare(
          'SELECT 1 FROM credits WHERE narration = ? AND consumed_by_order IS NOT NULL LIMIT 1',
        )
        .get(narration);
      return row !== undefined;
    },
  };
}

export function storeEvidence(
  db: DB,
  e: { userId: number; chatId: string; messageId: string; maskedText: string },
  now = Date.now(),
): number {
  const r = db
    .prepare(
      'INSERT INTO evidence (user_id, chat_id, message_id, masked_text, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(e.userId, e.chatId, e.messageId, e.maskedText, now);
  return Number(r.lastInsertRowid);
}

export function saveVerdict(
  db: DB,
  kind: string,
  subjectId: string,
  result: string,
  reasons: unknown,
  now = Date.now(),
): void {
  db.prepare(
    'INSERT INTO verdicts (kind, subject_id, result, reasons_json, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(kind, subjectId, result, JSON.stringify(reasons), now);
}
