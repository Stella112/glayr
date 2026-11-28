import { describe, expect, it } from 'vitest';
import {
  MockWalletHistoryAdapter,
  checkClaims,
  type TruthSource,
  type WalletHistoryAdapter,
} from '../src/engines/truth.ts';

const okSource = (over: Partial<TruthSource> = {}): TruthSource => ({
  label: 'OKX demo',
  checkReady: async () => ({ ok: true }),
  balances: async () => [{ ccy: 'USDT', availBal: '5000', eq: '5000' }],
  listPending: async () => [],
  ...over,
});
const mockWallet = new MockWalletHistoryAdapter();
const NOW = 1_800_000_000_000;

describe('checkClaims', () => {
  it('demo claim: pending withdrawal → CLAIM_FALSE, tagged MOCK (wallet history)', async () => {
    const r = await checkClaims(['WITHDRAWAL_PENDING'], okSource(), mockWallet, NOW);
    expect(r.verdict).toBe('CLAIM_FALSE');
    expect(r.claims[0]).toMatchObject({
      result: 'DISPROVED',
      finding: 'Glayr found no pending withdrawal',
      mock: true,
    });
    expect(r.usesMock).toBe(true);
  });

  it('frozen / funds at risk are disproved from live reads (not mock)', async () => {
    const r = await checkClaims(['ACCOUNT_FROZEN', 'FUNDS_AT_RISK'], okSource(), mockWallet, NOW);
    expect(r.verdict).toBe('CLAIM_FALSE');
    expect(r.usesMock).toBe(false);
  });

  it('unauthorised login is NOT_CHECKABLE → UNKNOWN, never "fine"', async () => {
    const r = await checkClaims(['UNAUTHORISED_LOGIN'], okSource(), mockWallet, NOW);
    expect(r.verdict).toBe('UNKNOWN');
    expect(r.claims[0]!.result).toBe('NOT_CHECKABLE');
  });

  it('a real pending withdrawal is never reported as fine', async () => {
    const wallet: WalletHistoryAdapter = { isMock: false, pendingWithdrawals: async () => 1 };
    const r = await checkClaims(['WITHDRAWAL_PENDING'], okSource(), wallet, NOW);
    expect(r.verdict).toBe('UNKNOWN');
    expect(r.claims[0]!.result).toBe('NOT_CHECKABLE');
  });

  it('exchange unreachable → CHECK_FAILED → UNKNOWN', async () => {
    const r = await checkClaims(
      ['ACCOUNT_FROZEN'],
      okSource({
        checkReady: async () => ({ ok: false, reason: 'EXCHANGE_UNREACHABLE', detail: 'timeout' }),
      }),
      mockWallet,
      NOW,
    );
    expect(r.verdict).toBe('UNKNOWN');
    expect(r.claims[0]!.finding).toMatch(/timeout/);
  });

  it('balances throwing → UNKNOWN', async () => {
    const r = await checkClaims(
      ['FUNDS_AT_RISK'],
      okSource({ balances: async () => Promise.reject(new Error('50113 invalid sign')) }),
      mockWallet,
      NOW,
    );
    expect(r.verdict).toBe('UNKNOWN');
  });

  it('no claims + healthy account → ACCOUNT_FINE', async () => {
    expect((await checkClaims([], okSource(), mockWallet, NOW)).verdict).toBe('ACCOUNT_FINE');
  });

  it('duplicate claims are checked once', async () => {
    const r = await checkClaims(['ACCOUNT_FROZEN', 'ACCOUNT_FROZEN'], okSource(), mockWallet, NOW);
    expect(r.claims).toHaveLength(1);
  });

  it('mixed: one disproved + one failed wallet check → UNKNOWN', async () => {
    const wallet: WalletHistoryAdapter = {
      isMock: true,
      pendingWithdrawals: async () => Promise.reject(new Error('x')),
    };
    const r = await checkClaims(['ACCOUNT_FROZEN', 'WITHDRAWAL_PENDING'], okSource(), wallet, NOW);
    expect(r.verdict).toBe('UNKNOWN');
  });
});

describe('claim status: verified / contradicted / unverified / stale', () => {
  const down = okSource({
    checkReady: async () => ({ ok: false, reason: 'EXCHANGE_UNREACHABLE', detail: 'timeout' }),
  });

  it('disproved → CONTRADICTED; pending withdrawal found → VERIFIED; login → UNVERIFIED', async () => {
    const a = await checkClaims(
      ['WITHDRAWAL_PENDING', 'UNAUTHORISED_LOGIN'],
      okSource(),
      mockWallet,
      NOW,
    );
    expect(a.claims.map((c) => [c.claim, c.status])).toEqual([
      ['WITHDRAWAL_PENDING', 'CONTRADICTED'],
      ['UNAUTHORISED_LOGIN', 'UNVERIFIED'],
    ]);
    const pending: WalletHistoryAdapter = { isMock: true, pendingWithdrawals: async () => 1 };
    const b = await checkClaims(['WITHDRAWAL_PENDING'], okSource(), pending, NOW);
    expect(b.claims[0]!.status).toBe('VERIFIED');
  });

  it('exchange down with a recent good check → STALE with its age; too old → UNVERIFIED', async () => {
    const good = await checkClaims(['ACCOUNT_FROZEN'], okSource(), mockWallet, NOW);
    const later = await checkClaims(['ACCOUNT_FROZEN'], down, mockWallet, NOW + 5 * 60_000, good);
    expect(later.claims[0]).toMatchObject({
      status: 'STALE',
      result: 'DISPROVED',
      evidenceAt: NOW,
    });
    expect(later.claims[0]!.finding).toMatch(/as of 5 min ago/);
    const tooLate = await checkClaims(
      ['ACCOUNT_FROZEN'],
      down,
      mockWallet,
      NOW + 20 * 60_000,
      good,
    );
    expect(tooLate.claims[0]).toMatchObject({ status: 'UNVERIFIED', result: 'CHECK_FAILED' });
  });

  it('no previous check and the exchange is down → UNVERIFIED', async () => {
    const r = await checkClaims(['FUNDS_AT_RISK'], down, mockWallet, NOW);
    expect(r.claims[0]!.status).toBe('UNVERIFIED');
  });
});

describe('deposit failed and unauthorised position claims', () => {
  it('no failed deposit (wallet history, MOCK) and no open positions → CONTRADICTED', async () => {
    const src = okSource({ positions: async () => ({ open: 0 }) });
    const r = await checkClaims(['DEPOSIT_FAILED', 'UNAUTHORISED_POSITION'], src, mockWallet, NOW);
    expect(r.claims.map((c) => [c.claim, c.status, c.mock])).toEqual([
      ['DEPOSIT_FAILED', 'CONTRADICTED', true],
      ['UNAUTHORISED_POSITION', 'CONTRADICTED', false],
    ]);
  });
  it('an open position supports the claim → VERIFIED; no positions API → UNVERIFIED', async () => {
    const r = await checkClaims(
      ['UNAUTHORISED_POSITION'],
      okSource({ positions: async () => ({ open: 2 }) }),
      mockWallet,
      NOW,
    );
    expect(r.claims[0]!.status).toBe('VERIFIED');
    const n = await checkClaims(['UNAUTHORISED_POSITION'], okSource(), mockWallet, NOW);
    expect(n.claims[0]!.status).toBe('UNVERIFIED');
  });
});
