/**
 * Glayr Watch (CLAUDE.md P1-2): keeps the ScamSniffer and MetaMask phishing lists in SQLite, answers Guard's
 * "is this link listed?" from there, and reports what is new since the previous run. The first run is a
 * baseline (everything is "new"), so it never raises an alert.
 * Glayr's own Guard numbers in the report are counts and reason codes only: no names, no message text.
 */
import type { DB } from '../db.ts';
import type { DomainSet } from './guard.ts';

export function ensureWatchSchema(db: DB): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS blocklist (
  domain TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  first_seen INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS watch_runs (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  total INTEGER NOT NULL,
  added INTEGER NOT NULL,
  removed INTEGER NOT NULL,
  baseline INTEGER NOT NULL
);`);
}

export interface WatchLists {
  scamsniffer: readonly string[];
  metamask: { blacklist: readonly string[]; whitelist: readonly string[] };
}

export interface WatchReport {
  ts: number;
  baseline: boolean;
  total: number;
  added: number;
  /** Listed sites removed because MetaMask allowlists them. */
  removed: number;
  examples: string[];
  bySource: { scamsniffer: number; metamask: number };
}

export function ingestLists(db: DB, lists: WatchLists, now: number): WatchReport {
  ensureWatchSchema(db);
  const baseline = !db.prepare('SELECT 1 FROM watch_runs LIMIT 1').get();
  const ins = db.prepare(
    'INSERT OR IGNORE INTO blocklist (domain, source, first_seen) VALUES (?, ?, ?)',
  );
  const del = db.prepare('DELETE FROM blocklist WHERE domain = ?');
  const examples: string[] = [];
  const allow = new Set(lists.metamask.whitelist);
  const bySource = { scamsniffer: 0, metamask: 0 };
  let removed = 0;
  db.transaction(() => {
    for (const [source, list] of [
      ['scamsniffer', lists.scamsniffer],
      ['metamask', lists.metamask.blacklist],
    ] as const) {
      for (const d of list) {
        if (allow.has(d)) continue; // allowlisted by MetaMask: never stored
        if (ins.run(d, source, now).changes > 0) {
          bySource[source]++;
          if (examples.length < 3) examples.push(d);
        }
      }
    }
    for (const d of lists.metamask.whitelist) removed += del.run(d).changes;
  })();
  const total = (db.prepare('SELECT COUNT(*) n FROM blocklist').get() as { n: number }).n;
  const added = bySource.scamsniffer + bySource.metamask;
  db.prepare(
    'INSERT INTO watch_runs (ts, total, added, removed, baseline) VALUES (?, ?, ?, ?, ?)',
  ).run(now, total, added, removed, baseline ? 1 : 0);
  return { ts: now, baseline, total, added, removed, examples, bySource };
}

export function lastWatchRun(db: DB): { ts: number; total: number; added: number } | undefined {
  ensureWatchSchema(db);
  return db.prepare('SELECT ts, total, added FROM watch_runs ORDER BY id DESC LIMIT 1').get() as
    { ts: number; total: number; added: number } | undefined;
}

/** Guard's blocklist, answered from SQLite (about 480k rows; not held in memory). */
export function sqliteDomainSet(db: DB): DomainSet {
  ensureWatchSchema(db);
  const q = db.prepare('SELECT 1 FROM blocklist WHERE domain = ?');
  return { has: (d) => q.get(d) !== undefined };
}

/** Glayr's own Guard detections in the last day: counts and reason codes only (no personal data). */
export function guardStats(db: DB, now: number): { high: number; topCodes: string[] } {
  const rows = db
    .prepare("SELECT result, reasons_json r FROM verdicts WHERE kind = 'guard' AND created_at > ?")
    .all(now - 24 * 3600_000) as Array<{ result: string; r: string }>;
  const counts = new Map<string, number>();
  let high = 0;
  for (const row of rows) {
    if (row.result === 'HIGH') high++;
    try {
      for (const c of JSON.parse(row.r) as unknown[]) {
        if (typeof c === 'string') counts.set(c, (counts.get(c) ?? 0) + 1);
      }
    } catch {
      // ignore malformed rows
    }
  }
  const topCodes = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([c]) => c);
  return { high, topCodes };
}

/** Channel post text (P1-2). Plain facts with their sources; no advice. */
export function watchPostText(r: WatchReport, g: { high: number; topCodes: string[] }): string {
  return [
    '🛰 Glayr Watch · daily scam-site update',
    `${r.added.toLocaleString('en-US')} new phishing sites on the public lists since the last check (ScamSniffer ${r.bySource.scamsniffer.toLocaleString('en-US')}, MetaMask ${r.bySource.metamask.toLocaleString('en-US')}).`,
    r.examples.length
      ? `Examples (do not open): ${r.examples.map((e) => e.replace(/\./g, '[.]')).join(', ')}`
      : '',
    `Total watched: ${r.total.toLocaleString('en-US')}.`,
    g.high > 0
      ? `Glayr Guard flagged ${g.high} high-risk forwarded message(s) in 24 h${g.topCodes.length ? ` · top signals: ${g.topCodes.join(', ')}` : ''}.`
      : '',
    'Sources: ScamSniffer scam-database (7-day delayed public copy), MetaMask eth-phishing-detect.',
  ]
    .filter(Boolean)
    .join('\n');
}

// ── Official exchange announcements (OKX public API) ─────────────────────────────────────────────────

export interface Announcement {
  annType: string;
  title: string;
  url: string;
  pTime: number;
}

/** Titles that matter for money safety: security, scams, maintenance, deposit/withdrawal changes, delistings. */
const SECURITY_RELEVANT =
  /\b(security|phishing|scam|fraud|impersonat|fake|maintenance|upgrade|suspen|halt|resum|deposit|withdraw|delist|migration|migrate|swap|rebrand|hack|exploit|outage|disruption|regulat|complian|licen[cs]|sanction|mica|kyc|aml|travel rule)/i;

export function isSecurityRelevant(a: Announcement): boolean {
  return SECURITY_RELEVANT.test(a.title) || /delist|security|maintenance/i.test(a.annType);
}

/**
 * Stores announcements; returns only security-relevant ones not seen before. The first run is a baseline
 * (stores everything, reports nothing) so a restart never floods the user.
 */
export function ingestAnnouncements(
  db: DB,
  source: string,
  items: readonly Announcement[],
  now: number,
  /** Which new items to report (default: security-relevant only). */
  relevant: (a: Announcement) => boolean = isSecurityRelevant,
): { baseline: boolean; fresh: Announcement[] } {
  db.exec(`CREATE TABLE IF NOT EXISTS watch_announcements (
  url TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  ann_type TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  seen_at INTEGER NOT NULL
) WITHOUT ROWID;`);
  const baseline = !db
    .prepare('SELECT 1 FROM watch_announcements WHERE source = ? LIMIT 1')
    .get(source);
  const ins = db.prepare(
    'INSERT OR IGNORE INTO watch_announcements (url, source, title, ann_type, published_at, seen_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const fresh: Announcement[] = [];
  db.transaction(() => {
    for (const a of items) {
      if (
        ins.run(a.url, source, a.title, a.annType, a.pTime, now).changes > 0 &&
        relevant(a)
      ) {
        fresh.push(a);
      }
    }
  })();
  return { baseline, fresh: baseline ? [] : fresh };
}
