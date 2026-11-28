import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, saveVerdict, type DB } from '../src/db.ts';
import { detectScam } from '../src/engines/guard.ts';
import {
  guardStats,
  ingestLists,
  lastWatchRun,
  sqliteDomainSet,
  watchPostText,
} from '../src/engines/watch.ts';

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
