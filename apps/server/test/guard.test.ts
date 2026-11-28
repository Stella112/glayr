import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  levenshtein,
  minWindowDistance,
  normalizeText,
  plainName,
  skeleton,
} from '../src/engines/confusables.ts';
import {
  checkName,
  detectScam,
  extractDomains,
  isBlocklistedHost,
  type AccountClaim,
  type GuardContext,
  type GuardInput,
  type ReasonCode,
  type Risk,
} from '../src/engines/guard.ts';

interface Sample {
  id: string;
  input: GuardInput;
  expectedRisk: Risk;
  mustIncludeCodes?: ReasonCode[];
  expectedClaims?: AccountClaim[];
  expectedBrand?: string;
  note: string;
}

const samples = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../../fixtures/guard/samples.json'), 'utf8'),
) as Sample[];

// Test-only context: made-up domains and a made-up verified username.
const ctx: GuardContext = {
  blocklistDomains: new Set(['bybit-verify-wallet.example', 'claim-okx-bonus.example']),
  verifiedOfficialUsernames: new Set(['GlayrDemoOfficial']),
};
const emptyCtx: GuardContext = {
  blocklistDomains: new Set(),
  verifiedOfficialUsernames: new Set(),
};

describe('guard samples (fixtures/guard/samples.json)', () => {
  it('has at least 24 samples, at least 6 of them LOW, all ids unique', () => {
    expect(samples.length).toBeGreaterThanOrEqual(24);
    expect(samples.filter((s) => s.expectedRisk === 'LOW').length).toBeGreaterThanOrEqual(6);
    expect(new Set(samples.map((s) => s.id)).size).toBe(samples.length);
  });

  for (const s of samples) {
    it(`${s.id} → ${s.expectedRisk}`, () => {
      const r = detectScam(s.input, ctx);
      expect(r.risk, JSON.stringify(r)).toBe(s.expectedRisk);
      for (const c of s.mustIncludeCodes ?? []) expect(r.codes).toContain(c);
      if (s.expectedRisk === 'LOW') expect(r.codes).toEqual([]);
      expect(r.accountClaims).toEqual(s.expectedClaims ?? []);
      if (s.expectedBrand !== undefined) expect(r.brand).toBe(s.expectedBrand);
      expect(r.reasons).toHaveLength(r.codes.length);
      // Reasons must never echo the message body.
      for (const reason of r.reasons) expect(s.input.text).not.toContain(reason);
    });
  }
});

describe('detectScam rules', () => {
  const demo: GuardInput = {
    text: 'Hello, this is Bybit Support. A withdrawal of 2,450 USDT from your account is pending.',
    forwardedPrivateDm: true,
  };

  it('the demo message is HIGH with the first-contact reason', () => {
    const r = detectScam(demo, emptyCtx);
    expect(r.risk).toBe('HIGH');
    expect(r.codes[0]).toBe('FIRST_CONTACT_STAFF');
    expect(r.reasons).toContain('Staff never DM first');
    expect(r.brand).toBe('Bybit');
    expect(r.accountClaims).toEqual(['WITHDRAWAL_PENDING']);
  });

  it('the same staff claim not from a private DM is not first-contact', () => {
    const r = detectScam({ ...demo, forwardedPrivateDm: false }, emptyCtx);
    expect(r.codes).not.toContain('FIRST_CONTACT_STAFF');
    expect(r.codes).toContain('STAFF_CLAIM');
    expect(r.risk).toBe('MEDIUM');
  });

  it('a blocklisted link is HIGH on its own and only with the right context', () => {
    const input: GuardInput = {
      text: 'see bybit-verify-wallet.example',
      forwardedPrivateDm: false,
    };
    expect(detectScam(input, ctx).risk).toBe('HIGH');
    expect(detectScam(input, ctx).blocklistedDomains).toEqual(['bybit-verify-wallet.example']);
    expect(detectScam(input, emptyCtx).risk).toBe('LOW');
  });

  it('secret requests and remote access are HIGH on their own', () => {
    for (const text of [
      'what is your seed phrase?',
      'tell me the OTP',
      'please share your 2FA code',
      'install anydesk',
    ]) {
      expect(detectScam({ text, forwardedPrivateDm: false }, emptyCtx).risk).toBe('HIGH');
    }
  });

  it('homoglyph text still triggers the staff claim', () => {
    // Cyrillic о and Х in "OKХ".
    const r = detectScam({ text: 'OKХ suppоrt here', forwardedPrivateDm: true }, emptyCtx);
    expect(r.codes).toContain('STAFF_CLAIM');
    expect(r.brand).toBe('OKX');
  });

  it('exact verified username is not a lookalike, a near copy is', () => {
    const v = {
      verifiedOfficialUsernames: new Set(['GlayrDemoOfficial']),
      blocklistDomains: new Set<string>(),
    };
    const exact = detectScam(
      { text: 'hi', sender: { username: '@glayrdemoofficial' }, forwardedPrivateDm: true },
      v,
    );
    expect(exact.codes).toEqual([]);
    const near = detectScam(
      { text: 'hi', sender: { username: 'GlayrDem0Official' }, forwardedPrivateDm: true },
      v,
    );
    expect(near.codes).toEqual(['LOOKALIKE_NAME']);
    expect(near.reasons[0]).toBe('Name imitates @glayrdemoofficial');
  });

  it('a hidden sender with only a display name is checked', () => {
    const r = detectScam(
      {
        text: 'hello',
        sender: { displayName: 'Bybit Supp0rt', hidden: true },
        forwardedPrivateDm: true,
      },
      emptyCtx,
    );
    expect(r.codes).toEqual(['FIRST_CONTACT_STAFF', 'STAFF_CLAIM', 'LOOKALIKE_NAME']);
  });
});

describe('checkName', () => {
  const none = new Set<string>();
  it('flags OfficiaISafeguardRobot as look-alike letters', () => {
    expect(checkName('OfficiaISafeguardRobot', none).lookalike?.kind).toBe('word');
  });
  it('flags brand typos and homoglyphs', () => {
    expect(checkName('Binnance_Help', none)).toEqual({
      staffBrand: 'Binance',
      lookalike: { target: 'Binance', kind: 'brand' },
    });
    expect(checkName('Bуbit', none).lookalike?.target).toBe('Bybit'); // Cyrillic у
    expect(checkName('C0inbase', none).lookalike?.target).toBe('Coinbase');
  });
  it('does not flag plain names or a correctly spelled brand without a staff word', () => {
    expect(checkName('Sam Example', none)).toEqual({});
    expect(checkName('okx_fan_club', none)).toEqual({});
    expect(checkName('Coin Base Camp', none)).toEqual({});
  });
  it('treats brand + staff word as a staff claim, not a lookalike', () => {
    expect(checkName('BybitSupport', none)).toEqual({ staffBrand: 'Bybit' });
  });
});

describe('confusables helpers', () => {
  it('levenshtein', () => {
    expect(levenshtein('', '')).toBe(0);
    expect(levenshtein('abc', '')).toBe(3);
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(levenshtein('bybit', 'bybitt')).toBe(1);
    expect(levenshtein('binance', 'blnance')).toBe(1);
  });

  it('minWindowDistance finds a fuzzy substring within budget', () => {
    expect(minWindowDistance('xxbinnancexx', 'binance', 2)).toBe(1);
    expect(minWindowDistance('hello', 'binance', 2)).toBe(Infinity);
    expect(minWindowDistance('abcokx', 'okx', 0)).toBe(0);
  });

  it('skeleton collapses look-alike characters', () => {
    expect(skeleton('OfficiaISafeguard')).toBe(skeleton('OfficialSafeguard'));
    expect(skeleton('Adrnin')).toBe(skeleton('Admin'));
    expect(skeleton('B1nance')).toBe(skeleton('Binance'));
    expect(skeleton('C0INBASE')).toBe(skeleton('coinbase'));
    expect(skeleton('Вуbit')).toBe(skeleton('bybit')); // Cyrillic В, у
    expect(skeleton('bу​bit')).toBe(skeleton('bybit')); // zero-width space
    expect(skeleton('@Bybit_Support')).toBe('byb' + 'lt' + 'support');
  });

  it('plainName keeps homoglyphs distinct', () => {
    expect(plainName('OfficiaI_Bot')).toBe('officiaibot');
    expect(plainName('Вуbit')).not.toBe('bybit');
  });

  it('normalizeText maps other-script letters but keeps digits and URLs', () => {
    expect(normalizeText('Вуbit  SUPPORT: 2,450 USDT')).toBe('bybit support: 2,450 usdt');
    expect(normalizeText('I’m here')).toBe("i'm here");
  });
});

describe('extractDomains / isBlocklistedHost', () => {
  it('extracts URLs, bare domains and e-mail domains', () => {
    expect(
      extractDomains('Go to https://Sub.Example.com/path?x=1, or mail me at a@b.example.org.'),
    ).toEqual(['sub.example.com', 'b.example.org']);
    expect(extractDomains('visit bybit-verify-wallet.example now')).toEqual([
      'bybit-verify-wallet.example',
    ]);
  });

  it('refangs defanged links', () => {
    expect(extractDomains('hxxps://evil[.]example/login')).toEqual(['evil.example']);
    expect(extractDomains('evil(.)example')).toEqual(['evil.example']);
  });

  it('ignores numbers, abbreviations and plain words', () => {
    expect(extractDomains('Price 1.5 BTC, e.g. tomorrow. Ok.')).toEqual([]);
  });

  it('matches the host or any parent domain', () => {
    const list = new Set(['claim-okx-bonus.example']);
    expect(isBlocklistedHost('claim-okx-bonus.example', list)).toBe(true);
    expect(isBlocklistedHost('a.b.claim-okx-bonus.example', list)).toBe(true);
    expect(isBlocklistedHost('CLAIM-OKX-BONUS.EXAMPLE.', list)).toBe(true);
    expect(isBlocklistedHost('notclaim-okx-bonus.example', list)).toBe(false);
    expect(isBlocklistedHost('example', list)).toBe(false);
  });
});

describe('official accounts by permanent Telegram id', () => {
  // Synthetic ids/usernames only; the real allowlist starts empty and is filled by the owner.
  const ctx = (ids: Array<[number, string]>): GuardContext => ({
    blocklistDomains: new Set(),
    verifiedOfficialUsernames: new Set(),
    verifiedOfficialIds: new Map(ids),
  });
  const msg = 'Hello, this is Bybit Support. Your account needs review.';

  it('sender id on the allowlist → its staff-looking name is not held against it', () => {
    const r = detectScam(
      {
        text: 'Scheduled maintenance tonight.',
        forwardedPrivateDm: true,
        sender: { username: 'TestExchangeSupport', displayName: 'Bybit Support', userId: 777 },
      },
      ctx([[777, 'testexchangesupport']]),
    );
    expect(r.codes).not.toContain('STAFF_CLAIM');
    expect(r.codes).not.toContain('LOOKALIKE_NAME');
  });

  it('official username but a different account id → OFFICIAL_ID_MISMATCH, HIGH', () => {
    const r = detectScam(
      {
        text: msg,
        forwardedPrivateDm: true,
        sender: { username: 'TestExchangeSupport', userId: 999 },
      },
      ctx([[777, 'testexchangesupport']]),
    );
    expect(r.codes[0]).toBe('OFFICIAL_ID_MISMATCH');
    expect(r.risk).toBe('HIGH');
  });

  it('empty allowlist (the default) changes nothing', () => {
    const r = detectScam(
      { text: msg, forwardedPrivateDm: true, sender: { username: 'x', userId: 1 } },
      ctx([]),
    );
    expect(r.codes).not.toContain('OFFICIAL_ID_MISMATCH');
  });
});

describe('new account claims are recognised', () => {
  const ctx: GuardContext = { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() };
  it.each<[string, AccountClaim]>([
    ['Your deposit failed and is stuck, contact us to release it', 'DEPOSIT_FAILED'],
    ['We see unauthorized trades on your account', 'UNAUTHORISED_POSITION'],
    ['Your account has been compromised, act now', 'UNAUTHORISED_POSITION'],
  ])('%s', (text, claim) => {
    expect(detectScam({ text, forwardedPrivateDm: true }, ctx).accountClaims).toContain(claim);
  });
});

describe('account indicators', () => {
  const ctx: GuardContext = { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() };
  const text = 'Hello, I am Binance support. Please confirm your account.';
  it('staff claim from a bot account or an account without a username adds a reason', () => {
    expect(
      detectScam(
        { text, forwardedPrivateDm: false, sender: { displayName: 'Support', isBot: true } },
        ctx,
      ).reasons,
    ).toContain('Sender is a bot account, not a person');
    expect(
      detectScam({ text, forwardedPrivateDm: false, sender: { displayName: 'Support' } }, ctx)
        .reasons,
    ).toContain('Sender has no username');
  });
  it('no staff claim → no account indicator', () => {
    const r = detectScam(
      { text: 'lunch at 1?', forwardedPrivateDm: false, sender: { displayName: 'A' } },
      ctx,
    );
    expect(r.codes).not.toContain('ACCOUNT_INDICATOR');
  });
});
