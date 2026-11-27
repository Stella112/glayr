import { beforeEach, describe, expect, it } from 'vitest';
import {
  audit,
  consumeCredit,
  dbLedger,
  insertCredit,
  listCredits,
  openDb,
  setTrustedContact,
  storeEvidence,
  upsertUser,
  type DB,
  type StoredCredit,
} from '../src/db.ts';
import { matchCredit } from '../src/engines/release.ts';

let db: DB;
const credit = (over: Partial<StoredCredit> = {}): StoredCredit => ({
  provider: 'paystack',
  reference: 'ref-1',
  amountMinor: 25_000_000,
  currency: 'NGN',
  senderName: 'Ada Okafor',
  senderNameIsMock: true,
  narration: 'order 1',
  receivedAt: 2_000,
  ...over,
});

beforeEach(() => {
  db = openDb(':memory:');
});

describe('schema', () => {
  it('creates every table from CLAUDE.md §8', () => {
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{
        name: string;
      }>
    )
      .map((t) => t.name)
      .sort();
    expect(tables).toEqual(
      [
        'audit',
        'credits',
        'evidence',
        'exchange_keys',
        'orders_snapshot',
        'p2p_orders',
        'receipts',
        'sessions',
        'trade_state',
        'users',
        'verdicts',
      ].sort(),
    );
  });

  it('openDb is idempotent', () => {
    expect(() => db.exec('SELECT 1')).not.toThrow();
  });
});

describe('users and audit', () => {
  it('upsertUser returns the same id twice', () => {
    const a = upsertUser(db, 111, 1);
    expect(upsertUser(db, 111, 2)).toBe(a);
    setTrustedContact(db, 111, 222);
    expect(db.prepare('SELECT trusted_contact_tg_id t FROM users WHERE id=?').get(a)).toEqual({
      t: 222,
    });
  });

  it('audit rows are appended', () => {
    audit(db, 'trade', 'ARMED', { exchange: 'OKX demo' }, 5);
    expect(db.prepare('SELECT actor, action, details_json FROM audit').get()).toEqual({
      actor: 'trade',
      action: 'ARMED',
      details_json: '{"exchange":"OKX demo"}',
    });
  });

  it('stores evidence', () => {
    const uid = upsertUser(db, 1);
    const id = storeEvidence(db, {
      userId: uid,
      chatId: 'c',
      messageId: 'm',
      maskedText: 'B**** S****: ...',
    });
    expect(id).toBeGreaterThan(0);
  });
});

describe('credits ledger (one credit → one order)', () => {
  it('a reference is stored once', () => {
    expect(insertCredit(db, credit())).toBe(true);
    expect(insertCredit(db, credit())).toBe(false);
    expect(listCredits(db)).toHaveLength(1);
    expect(listCredits(db)[0]!.senderNameIsMock).toBe(true);
  });

  it('a credit can be consumed only once', () => {
    insertCredit(db, credit());
    expect(consumeCredit(db, 'ref-1', 'order-A')).toBe(true);
    expect(consumeCredit(db, 'ref-1', 'order-B')).toBe(false);
    expect(dbLedger(db).consumedBy('ref-1')).toBe('order-A');
  });

  it('an order can consume only one credit (UNIQUE consumed_by_order)', () => {
    insertCredit(db, credit());
    insertCredit(db, credit({ reference: 'ref-2', narration: 'other' }));
    consumeCredit(db, 'ref-1', 'order-A');
    expect(() => consumeCredit(db, 'ref-2', 'order-A')).toThrow(/UNIQUE/);
  });

  it('end to end with the matcher: second order using the same payment → REUSED_REF', () => {
    insertCredit(db, credit());
    const orderA = {
      externalId: 'order-A',
      amountMinor: 25_000_000,
      currency: 'NGN',
      buyerRealName: 'Ada Okafor',
      createdAt: 1_000,
    };
    const first = matchCredit(orderA, listCredits(db), dbLedger(db));
    expect(first.verdict).toBe('PAID_MATCH');
    expect(consumeCredit(db, first.credit!.reference, orderA.externalId)).toBe(true);

    const orderB = { ...orderA, externalId: 'order-B' };
    expect(matchCredit(orderB, listCredits(db), dbLedger(db)).verdict).toBe('REUSED_REF');
    // Re-checking the original order is not reuse.
    expect(matchCredit(orderA, listCredits(db), dbLedger(db)).verdict).toBe('PAID_MATCH');
  });

  it('a new credit whose narration matches a consumed one → REUSED_REF', () => {
    insertCredit(db, credit());
    consumeCredit(db, 'ref-1', 'order-A');
    insertCredit(db, credit({ reference: 'ref-9', receivedAt: 3_000 }));
    const orderC = {
      externalId: 'order-C',
      amountMinor: 25_000_000,
      currency: 'NGN',
      buyerRealName: 'Ada Okafor',
      createdAt: 2_500,
    };
    expect(matchCredit(orderC, listCredits(db), dbLedger(db)).verdict).toBe('REUSED_REF');
  });
});
