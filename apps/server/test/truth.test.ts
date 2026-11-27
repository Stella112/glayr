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
