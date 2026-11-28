import { describe, it, expect } from 'vitest';
import {
  matchCredit,
  sharesNamePart,
  type Credit,
  type CreditLedger,
  type P2POrder,
} from '../src/engines/release.ts';

// All names and references are synthetic.
const T0 = Date.UTC(2026, 10, 27, 10, 0, 0);

const order: P2POrder = {
  externalId: 'ORD-1',
  amountMinor: 25_000_000, // NGN 250,000.00 in kobo
  currency: 'NGN',
  buyerRealName: 'Ada Chioma Okafor',
  createdAt: T0,
};

function credit(over: Partial<Credit> = {}): Credit {
  return {
    provider: 'paystack',
    reference: 'ref_abc123',
    amountMinor: 25_000_000,
    currency: 'NGN',
    senderName: 'Ada Chioma Okafor',
    senderNameIsMock: false,
    receivedAt: T0 + 60_000,
    ...over,
  };
}

function ledger(consumed: Record<string, string> = {}, narrations: string[] = []): CreditLedger {
  return {
    consumedBy: (ref) => consumed[ref],
    narrationSeen: (n) => narrations.includes(n),
  };
}

const empty = ledger();

describe('matchCredit', () => {
  it('exact amount + same name => PAID_MATCH', () => {
    const r = matchCredit(order, [credit()], empty);
    expect(r.verdict).toBe('PAID_MATCH');
    expect(r.credit?.reference).toBe('ref_abc123');
    expect(r.nameScore).toBe(1);
  });

  it('title, case, punctuation and order variations pass', () => {
    const r = matchCredit(order, [credit({ senderName: 'MRS. OKAFOR, Ada-Chioma' })], empty);
    expect(r.verdict).toBe('PAID_MATCH');
  });

  it('sender missing the middle name passes', () => {
    const r = matchCredit(order, [credit({ senderName: 'Ada Okafor' })], empty);
    expect(r.verdict).toBe('PAID_MATCH');
  });

  it('transliteration (é/ñ) passes', () => {
    const o = { ...order, buyerRealName: 'José Muñoz' };
    const r = matchCredit(o, [credit({ senderName: 'JOSE MUNOZ' })], empty);
    expect(r.verdict).toBe('PAID_MATCH');
  });

  it('different person => PAID_NAME_MISMATCH', () => {
    const r = matchCredit(order, [credit({ senderName: 'Kunle Bakare' })], empty);
    expect(r.verdict).toBe('PAID_NAME_MISMATCH');
    expect(r.reasons.join(' ')).toMatch(/third-party payer/);
    expect(r.nameScore).toBeLessThan(0.85);
  });

  it('under-payment => PARTIAL', () => {
    const r = matchCredit(order, [credit({ amountMinor: 20_000_000 })], empty);
    expect(r.verdict).toBe('PARTIAL');
    expect(r.reasons).toContain('amount differs from order');
  });

  it('over-payment => PARTIAL with "amount differs from order"', () => {
    const r = matchCredit(order, [credit({ amountMinor: 25_000_100 })], empty);
    expect(r.verdict).toBe('PARTIAL');
    expect(r.reasons).toContain('amount differs from order');
  });

  it('wrong currency => NO_CREDIT', () => {
    const r = matchCredit(order, [credit({ currency: 'GHS' })], empty);
    expect(r.verdict).toBe('NO_CREDIT');
  });

  it('credit received before order creation => NO_CREDIT', () => {
    const r = matchCredit(order, [credit({ receivedAt: T0 - 1 })], empty);
    expect(r.verdict).toBe('NO_CREDIT');
  });

  it('empty credit list (fake screenshot) => NO_CREDIT', () => {
    const r = matchCredit(order, [], empty);
    expect(r.verdict).toBe('NO_CREDIT');
    expect(r.credit).toBeUndefined();
    expect(r.reasons.length).toBeGreaterThan(0);
  });

  it('reference consumed by another order => REUSED_REF', () => {
    const r = matchCredit(order, [credit()], ledger({ ref_abc123: 'ORD-0' }));
    expect(r.verdict).toBe('REUSED_REF');
    expect(r.reasons[0]).toMatch(/ORD-0/);
  });

  it('reference consumed by the SAME order is not reuse', () => {
    const r = matchCredit(
      order,
      [credit({ narration: 'p2p ORD-1' })],
      ledger({ ref_abc123: 'ORD-1' }, ['p2p ORD-1']),
    );
    expect(r.verdict).toBe('PAID_MATCH');
  });

  it('narration seen before => REUSED_REF', () => {
    const r = matchCredit(
      order,
      [credit({ narration: 'TRF/ADA/0091' })],
      ledger({}, ['TRF/ADA/0091']),
    );
    expect(r.verdict).toBe('REUSED_REF');
    expect(r.reasons[0]).toMatch(/narration/);
  });

  it('empty narration is never treated as seen', () => {
    const r = matchCredit(order, [credit({ narration: '  ' })], ledger({}, ['  ', '']));
    expect(r.verdict).toBe('PAID_MATCH');
  });

  it('REUSED_REF wins over another exact matching credit', () => {
    const fresh = credit({ reference: 'ref_fresh' });
    const reused = credit({ reference: 'ref_old', amountMinor: 1 });
    const r = matchCredit(order, [fresh, reused], ledger({ ref_old: 'ORD-9' }));
    expect(r.verdict).toBe('REUSED_REF');
    expect(r.credit?.reference).toBe('ref_old');
  });

  it('prefers the exact-amount candidate among several', () => {
    const r = matchCredit(
      order,
      [credit({ reference: 'ref_part', amountMinor: 100 }), credit({ reference: 'ref_exact' })],
      empty,
    );
    expect(r.verdict).toBe('PAID_MATCH');
    expect(r.credit?.reference).toBe('ref_exact');
  });

  it('passes senderNameIsMock through', () => {
    const r = matchCredit(order, [credit({ senderNameIsMock: true })], empty);
    expect(r.verdict).toBe('PAID_MATCH');
    expect(r.senderNameIsMock).toBe(true);
    expect(r.reasons.join(' ')).toMatch(/MOCK/);
    expect(matchCredit(order, [], empty).senderNameIsMock).toBe(false);
  });

  it('respects the threshold parameter', () => {
    const c = credit({ senderName: 'Ada Okafur' });
    const lax = matchCredit(order, [c], empty, 0.85);
    const strict = matchCredit(order, [c], empty, 0.999);
    expect(lax.verdict).toBe('PAID_MATCH');
    // Same name parts, just below a very strict threshold: ambiguous, so a person reviews it.
    expect(strict.verdict).toBe('NAME_REVIEW');
  });

  it('never throws on bad input', () => {
    const bad = null as unknown as P2POrder;
    expect(matchCredit(bad, [credit()], empty).verdict).toBe('NO_CREDIT');
    const garbage = [
      null,
      { reference: 1 },
      credit({ amountMinor: Number.NaN }),
    ] as unknown as Credit[];
    expect(matchCredit(order, garbage, empty).verdict).toBe('NO_CREDIT');
    const throwing: CreditLedger = {
      consumedBy: () => {
        throw new Error('db down');
      },
      narrationSeen: () => false,
    };
    const r = matchCredit(order, [credit()], throwing);
    expect(r.verdict).not.toBe('PAID_MATCH');
  });
});

describe('NAME_REVIEW (ambiguous payer names)', () => {
  it.each([['same surname, different first name (relative?)', 'Ngozi Okafor']])(
    '%s → NAME_REVIEW',
    (_n, payer) => {
      expect(matchCredit(order, [credit({ senderName: payer })], empty).verdict).toBe(
        'NAME_REVIEW',
      );
    },
  );
  it.each([['Bola Adeyemi'], ['Chidi Eze']])(
    'clearly someone else (%s) → PAID_NAME_MISMATCH',
    (payer) => {
      expect(matchCredit(order, [credit({ senderName: payer })], empty).verdict).toBe(
        'PAID_NAME_MISMATCH',
      );
    },
  );
  it('sharesNamePart ignores short particles', () => {
    expect(sharesNamePart('Jo Ng', 'Jo Okafor')).toBe(false);
    expect(sharesNamePart('Ngozi Okafor', 'Ada Okafor')).toBe(true);
  });
});
