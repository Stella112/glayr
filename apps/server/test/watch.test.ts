import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, saveVerdict, type DB } from '../src/db.ts';
import { detectScam } from '../src/engines/guard.ts';
import {
  guardStats,
  ingestLists,
  lastWatchRun,
  sqliteDomainSet,
  watchPostText,
  ingestAnnouncements,
  isSecurityRelevant,
} from '../src/engines/watch.ts';
import { addScamReport, affectedAssets, detectCampaigns } from '../src/engines/watchCampaigns.ts';

let db: DB;
beforeEach(() => {
  db = openDb(':memory:');
});

const lists = (ss: string[], mm: string[], allow: string[] = []) => ({
  scamsniffer: ss,
  metamask: { blacklist: mm, whitelist: allow },
});

describe('ingestLists', () => {
  it('first run is a baseline; the next run reports only what is new', () => {
    const a = ingestLists(db, lists(['a-scam.com', 'b-scam.com'], ['c-phish.io']), 1000);
    expect(a).toMatchObject({
      baseline: true,
      total: 3,
      added: 3,
      bySource: { scamsniffer: 2, metamask: 1 },
    });
    const b = ingestLists(
      db,
      lists(['a-scam.com', 'b-scam.com', 'new-scam.xyz'], ['c-phish.io']),
      2000,
    );
    expect(b).toMatchObject({ baseline: false, total: 4, added: 1, examples: ['new-scam.xyz'] });
    expect(lastWatchRun(db)).toEqual({ ts: 2000, total: 4, added: 1 });
  });

  it('a site on both lists is stored once', () => {
    const r = ingestLists(db, lists(['dup.com'], ['dup.com']), 1);
    expect(r.total).toBe(1);
  });

  it('a site on a blocklist and the allowlist is never counted as new', () => {
    const lists2 = lists(['both.com', 'evil.com'], [], ['both.com']);
    expect(ingestLists(db, lists2, 1)).toMatchObject({ total: 1, added: 1 });
    expect(ingestLists(db, lists2, 2)).toMatchObject({ total: 1, added: 0, removed: 0 });
  });

  it('a stored site that MetaMask later allowlists is removed', () => {
    ingestLists(db, lists(['metamask.io', 'evil.com'], []), 1);
    const r = ingestLists(db, lists(['metamask.io', 'evil.com'], [], ['metamask.io']), 2);
    expect(r).toMatchObject({ total: 1, added: 0, removed: 1 });
  });
});

describe('Guard uses the Watch blocklist', () => {
  it('flags a link whose host or parent domain is listed', () => {
    ingestLists(db, lists(['scam-airdrop.com'], []), 1);
    const r = detectScam(
      {
        text: 'Claim your airdrop now: https://claim.scam-airdrop.com/start',
        forwardedPrivateDm: true,
      },
      { blocklistDomains: sqliteDomainSet(db), verifiedOfficialUsernames: new Set() },
    );
    expect(r.codes).toContain('BLOCKLISTED_LINK');
    expect(r.blocklistedDomains).toEqual(['claim.scam-airdrop.com']);
  });
  it('does not flag an unlisted link', () => {
    ingestLists(db, lists(['scam-airdrop.com'], []), 1);
    const r = detectScam(
      { text: 'see https://example.org', forwardedPrivateDm: true },
      { blocklistDomains: sqliteDomainSet(db), verifiedOfficialUsernames: new Set() },
    );
    expect(r.codes).not.toContain('BLOCKLISTED_LINK');
  });
});

describe('channel post', () => {
  it('uses counts and codes only, and defangs example links', () => {
    saveVerdict(db, 'guard', 'm1', 'HIGH', ['STAFF_CLAIM', 'FIRST_CONTACT_STAFF'], 5000);
    saveVerdict(db, 'guard', 'm2', 'HIGH', ['STAFF_CLAIM'], 5000);
    const g = guardStats(db, 6000);
    expect(g).toEqual({ high: 2, topCodes: ['STAFF_CLAIM', 'FIRST_CONTACT_STAFF'] });
    ingestLists(db, lists(['old.com'], []), 1);
    const r = ingestLists(db, lists(['old.com', 'fresh-scam.com'], []), 2);
    const text = watchPostText(r, g);
    expect(text).toContain('1 new phishing sites');
    expect(text).toContain('fresh-scam[.]com');
    expect(text).not.toContain('fresh-scam.com');
    expect(text).toContain('flagged 2 high-risk');
  });
});

describe('official announcements (OKX, real sample)', () => {
  const real = (
    JSON.parse(
      readFileSync(
        new URL('../../../fixtures/okx/announcements-and-status.json', import.meta.url),
        'utf8',
      ),
    ) as Record<
      string,
      {
        data: Array<{
          details: Array<{ annType: string; title: string; url: string; pTime: string }>;
        }>;
      }
    >
  )['/api/v5/support/announcements']!.data[0]!.details.map((d) => ({
    ...d,
    pTime: Number(d.pTime),
  }));

  it('flags delistings and migrations, not promotions', () => {
    const relevant = real.filter(isSecurityRelevant).map((a) => a.title);
    expect(relevant).toContain('OKX to support VELODROME crypto migration');
    expect(relevant.some((t) => /delist/i.test(t))).toBe(true);
    expect(relevant).not.toContain('2026 Year-End Gift Announcement');
  });

  it('first run is a baseline; later only new relevant ones', () => {
    expect(ingestAnnouncements(db, 'okx', real, 1)).toEqual({ baseline: true, fresh: [] });
    const fresh = {
      annType: 'announcements-latest-announcements',
      title: 'Security alert: fake OKX support accounts on Telegram',
      url: 'https://www.okx.com/help/test-security-alert',
      pTime: 2,
    };
    const promo = { ...fresh, title: 'Win a trip with OKX', url: 'https://www.okx.com/help/promo' };
    const r = ingestAnnouncements(db, 'okx', [...real, fresh, promo], 3);
    expect(r).toEqual({ baseline: false, fresh: [fresh] });
    expect(ingestAnnouncements(db, 'okx', [fresh], 4).fresh).toEqual([]);
  });
});

describe('Watch: campaigns, reports, regulatory, personalised', () => {
  it('three high-risk fake-Bybit messages in 24 h → one campaign alert, not repeated within a day', () => {
    for (let i = 0; i < 2; i++) {
      db.prepare('INSERT INTO audit (ts, actor, action, details_json) VALUES (?, ?, ?, ?)').run(
        1000 + i,
        'tg:x',
        'GUARD',
        JSON.stringify({ risk: 'HIGH', brand: 'Bybit' }),
      );
    }
    expect(detectCampaigns(db, 2000)).toEqual([]);
    addScamReport(db, { brand: 'Bybit', codes: ['STAFF_CLAIM'], domains: [] }, 1500);
    expect(detectCampaigns(db, 2000)).toEqual([{ brand: 'Bybit', count: 3 }]);
    expect(detectCampaigns(db, 3000)).toEqual([]);
  });
  it('reports keep no text', () => {
    addScamReport(db, { brand: 'OKX', codes: ['SECRET_REQUEST'], domains: ['bad.example'] }, 1);
    expect(Object.keys(db.prepare('SELECT * FROM scam_reports LIMIT 1').get() as object)).toEqual([
      'id',
      'ts',
      'brand',
      'codes_json',
      'domains_json',
    ]);
  });
  it('regulatory notices are relevant; asset mentions are personalised', () => {
    expect(
      isSecurityRelevant({
        annType: 'x',
        title: 'Update on MiCA licence for EU users',
        url: 'u',
        pTime: 1,
      }),
    ).toBe(true);
    expect(
      affectedAssets('OKX to delist DORA, ICX, STORJ and ELF', ['BTC', 'ICX', 'USDT']),
    ).toEqual(['ICX']);
  });
});
