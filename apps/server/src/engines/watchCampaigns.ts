/**
 * Glayr Watch extras (CLAUDE.md P1-2 / project description §3): fake-support campaigns, scams voluntarily reported
 * by users, and personalised exchange notices. Anonymised: only brands, signal codes and domains are stored.
 */
import type { DB } from '../db.ts';

function ensure(db: DB): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS scam_reports (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  brand TEXT,
  codes_json TEXT NOT NULL,
  domains_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS watch_campaigns (
  brand TEXT PRIMARY KEY,
  alerted_at INTEGER NOT NULL
);`);
}

/** A scam a user voluntarily reported (/report). Never stores the message text or who sent it. */
export function addScamReport(
  db: DB,
  r: { brand?: string; codes: readonly string[]; domains: readonly string[] },
  now: number,
): void {
  ensure(db);
  db.prepare(
    'INSERT INTO scam_reports (ts, brand, codes_json, domains_json) VALUES (?, ?, ?, ?)',
  ).run(now, r.brand ?? null, JSON.stringify(r.codes), JSON.stringify(r.domains));
}

/**
 * Fake-support campaigns: the same impersonated brand in at least `min` high-risk messages (Guard checks plus
 * user reports) within 24 h, not already announced in the last 24 h.
 */
export function detectCampaigns(
  db: DB,
  now: number,
  min = 3,
): Array<{ brand: string; count: number }> {
  ensure(db);
  const since = now - 24 * 3600_000;
  const counts = new Map<string, number>();
  const guardRows = db
    .prepare("SELECT details_json d FROM audit WHERE action = 'GUARD' AND ts > ?")
    .all(since) as Array<{ d: string }>;
  for (const row of guardRows) {
    try {
      const d = JSON.parse(row.d) as { risk?: string; brand?: string };
      if (d.risk === 'HIGH' && d.brand) counts.set(d.brand, (counts.get(d.brand) ?? 0) + 1);
    } catch {
      // ignore malformed rows
    }
  }
  const reportRows = db
    .prepare('SELECT brand b FROM scam_reports WHERE ts > ? AND brand IS NOT NULL')
    .all(since) as Array<{ b: string }>;
  for (const row of reportRows) counts.set(row.b, (counts.get(row.b) ?? 0) + 1);

  const out: Array<{ brand: string; count: number }> = [];
  for (const [brand, count] of counts) {
    if (count < min) continue;
    const last = db
      .prepare('SELECT alerted_at t FROM watch_campaigns WHERE brand = ?')
      .get(brand) as { t: number } | undefined;
    if (last && now - last.t < 24 * 3600_000) continue;
    db.prepare(
      'INSERT INTO watch_campaigns (brand, alerted_at) VALUES (?, ?) ON CONFLICT(brand) DO UPDATE SET alerted_at = excluded.alerted_at',
    ).run(brand, now);
    out.push({ brand, count });
  }
  return out;
}

/** Assets the user holds or trades that a notice title mentions, as whole-word tickers. */
export function affectedAssets(title: string, assets: readonly string[]): string[] {
  const words = new Set(
    title
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter(Boolean),
  );
  return assets.filter((a) => a.length >= 2 && words.has(a.toUpperCase()));
}
