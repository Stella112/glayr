/**
 * Official-account allowlist for Guard (CLAUDE.md §1.1: starts EMPTY; only entries the owner personally verified).
 * Keyed by the permanent Telegram user id; the username is kept to catch a released-and-reused username.
 */
import { audit, type DB } from './db.ts';

export function ensureOfficialsSchema(db: DB): void {
  db.exec(`CREATE TABLE IF NOT EXISTS official_accounts (
  tg_user_id INTEGER PRIMARY KEY,
  username TEXT NOT NULL,
  label TEXT NOT NULL,
  added_at INTEGER NOT NULL
);`);
}

/** Fills `into` (the live map Guard reads) from the table. */
export function loadOfficials(db: DB, into: Map<number, string>): void {
  ensureOfficialsSchema(db);
  into.clear();
  for (const r of db
    .prepare('SELECT tg_user_id id, username u FROM official_accounts')
    .all() as Array<{
    id: number;
    u: string;
  }>) {
    into.set(r.id, r.u);
  }
}

/** "/official add 123456789 @BybitHelp Bybit support" etc. Returns the bot's reply. */
export function officialCommand(
  db: DB,
  live: Map<number, string>,
  actorTgId: number,
  args: string,
  now: number,
): string {
  ensureOfficialsSchema(db);
  const add = /^add\s+(\d{3,15})\s+@?([A-Za-z0-9_]{4,32})\s+(.{2,40})$/.exec(args.trim());
  const rm = /^remove\s+(\d{3,15})$/.exec(args.trim());
  if (add) {
    const id = Number(add[1]);
    const username = add[2]!.toLowerCase();
    db.prepare(
      'INSERT INTO official_accounts (tg_user_id, username, label, added_at) VALUES (?, ?, ?, ?) ON CONFLICT(tg_user_id) DO UPDATE SET username = excluded.username, label = excluded.label',
    ).run(id, username, add[3]!.trim(), now);
    audit(db, `tg:${actorTgId}`, 'OFFICIAL_ADDED', { id, username }, now);
    loadOfficials(db, live);
    return `Added official account ${add[3]!.trim()} (@${username}, id ${id}). Messages from this exact account id are trusted; anyone else using @${username} is flagged.`;
  }
  if (rm) {
    const id = Number(rm[1]);
    db.prepare('DELETE FROM official_accounts WHERE tg_user_id = ?').run(id);
    audit(db, `tg:${actorTgId}`, 'OFFICIAL_REMOVED', { id }, now);
    loadOfficials(db, live);
    return `Removed official account id ${id}.`;
  }
  const rows = db
    .prepare('SELECT tg_user_id id, username u, label l FROM official_accounts ORDER BY added_at')
    .all() as Array<{ id: number; u: string; l: string }>;
  return [
    rows.length
      ? `Verified official accounts (${rows.length}):\n${rows.map((r) => `• ${r.l}: @${r.u} (id ${r.id})`).join('\n')}`
      : 'No official accounts yet. Glayr trusts nobody by default.',
    '',
    'Add only accounts you have checked yourself (e.g. linked from the exchange website):',
    '/official add <telegram user id> @username Label',
    '/official remove <telegram user id>',
  ].join('\n');
}
