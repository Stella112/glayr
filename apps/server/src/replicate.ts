/**
 * Supabase replication: SQLite stays the live engine; Supabase (Postgres) keeps the permanent record of
 * signed receipts, masked evidence and the audit trail. Rows are copied in id order and upserted, so a retry
 * never duplicates. Nothing secret or personal is sent: receipts and evidence are already masked, and
 * Telegram user/chat ids are not copied.
 *
 * VERIFIED: supabase.com/docs/guides/api/creating-routes (https://<ref>.supabase.co/rest/v1/<table>, `apikey`
 *   header); supabase.com/docs/guides/api/api-keys (secret keys go on `apikey`, not Bearer; legacy
 *   service_role JWTs still work); docs.postgrest.org tables_views (bulk insert = POST a JSON array;
 *   upsert = `Prefer: resolution=merge-duplicates` on the primary key; insert → 201) and preferences
 *   (`return=minimal`).
 */
import { assertAllowedUrl } from '@glayr/shared';
import type { DB } from './db.ts';

interface TableSpec {
  /** Supabase table (see supabase/migrations/0001_glayr.sql). */
  remote: string;
  /** SQLite query returning rows with id > ?; columns are sent as-is. */
  select: string;
}

const TABLES: Record<string, TableSpec> = {
  receipts: {
    remote: 'glayr_receipts',
    select:
      'SELECT id, kind, payload_json, signature, ed25519_sig, created_at FROM receipts WHERE id > ? ORDER BY id LIMIT 200',
  },
  evidence: {
    remote: 'glayr_evidence',
    select:
      'SELECT id, masked_text, deleted_by_sender, created_at FROM evidence WHERE id > ? ORDER BY id LIMIT 200',
  },
  audit: {
    remote: 'glayr_audit',
    select:
      'SELECT id, ts, actor, action, details_json FROM audit WHERE id > ? ORDER BY id LIMIT 200',
  },
};

export interface ReplicatorOptions {
  url: string;
  key: string;
  fetch?: typeof fetch;
}

export class SupabaseReplicator {
  private readonly db: DB;
  private readonly base: string;
  private readonly key: string;
  private readonly fetchImpl: typeof fetch;

  constructor(db: DB, o: ReplicatorOptions) {
    this.db = db;
    this.base = assertAllowedUrl(o.url, 'supabase').origin;
    this.key = o.key;
    this.fetchImpl = o.fetch ?? fetch;
    db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    // Same migration as ReceiptStore (receipts.ts), in case replication starts first.
    const cols = db.prepare('PRAGMA table_info(receipts)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'ed25519_sig'))
      db.exec('ALTER TABLE receipts ADD COLUMN ed25519_sig TEXT');
  }

  private cursor(table: string): number {
    const r = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(`supabase_cursor_${table}`) as { value: string } | undefined;
    return r ? Number(r.value) : 0;
  }

  private setCursor(table: string, id: number): void {
    this.db
      .prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(`supabase_cursor_${table}`, String(id));
  }

  /** One pass over every table. Returns rows copied per table; throws on the first HTTP error. */
  async syncOnce(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [local, spec] of Object.entries(TABLES)) {
      const rows = (
        this.db.prepare(spec.select).all(this.cursor(local)) as Array<{
          id: number;
          actor?: string;
        }>
      ).map((r) =>
        // Telegram user ids stay in SQLite only.
        r.actor !== undefined ? { ...r, actor: r.actor.replace(/^tg:\d+$/, 'tg:user') } : r,
      );
      out[local] = rows.length;
      if (rows.length === 0) continue;
      const url = assertAllowedUrl(`${this.base}/rest/v1/${spec.remote}`, 'supabase');
      const legacyJwt = this.key.startsWith('eyJ');
      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          apikey: this.key,
          ...(legacyJwt ? { Authorization: `Bearer ${this.key}` } : {}),
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(rows),
      });
      if (!res.ok) throw new Error(`Supabase ${spec.remote}: HTTP ${res.status}`);
      this.setCursor(local, rows.at(-1)!.id);
    }
    return out;
  }
}
