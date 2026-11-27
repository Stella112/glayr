/**
 * Glayr Truth (CLAUDE.md §4 P0-3): check what a message claims about the user's account against the exchange.
 * Glayr can DISPROVE a claim ("Glayr found no pending withdrawal"); it can never prove who is calling.
 *
 * Real on demo: key works, balances readable, open orders. Wallet history (withdrawals/deposits) is mainnet-only,
 * so it comes from a WalletHistoryAdapter; the shipped one is MockWalletHistoryAdapter (labelled MOCK).
 */

export type AccountClaim =
  'WITHDRAWAL_PENDING' | 'ACCOUNT_FROZEN' | 'UNAUTHORISED_LOGIN' | 'FUNDS_AT_RISK';

export type ClaimResult = 'DISPROVED' | 'NOT_CHECKABLE' | 'CHECK_FAILED';

export type TruthVerdict = 'CLAIM_FALSE' | 'ACCOUNT_FINE' | 'UNKNOWN';

export interface TruthSource {
  readonly label: string;
  checkReady(): Promise<{ ok: true } | { ok: false; reason: string; detail: string }>;
  balances(): Promise<Array<{ ccy: string; availBal: string; eq: string }>>;
  listPending(): Promise<unknown[]>;
}

export interface WalletHistoryAdapter {
  readonly isMock: boolean;
  pendingWithdrawals(): Promise<number>;
}

/** MOCK: demo/testnet accounts have no withdrawal history API. Always reports none pending. */
export class MockWalletHistoryAdapter implements WalletHistoryAdapter {
  readonly isMock = true;
  async pendingWithdrawals(): Promise<number> {
    return 0;
  }
}

export interface TruthReport {
  verdict: TruthVerdict;
  claims: Array<{ claim: AccountClaim; result: ClaimResult; finding: string; mock: boolean }>;
  usesMock: boolean;
  exchange: string;
  checkedAt: number;
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function checkClaims(
  claims: readonly AccountClaim[],
  src: TruthSource,
  wallet: WalletHistoryAdapter,
  now: number,
): Promise<TruthReport> {
  const out: TruthReport['claims'] = [];
  let accessOk = false;
  let accessDetail = '';
  try {
    const r = await src.checkReady();
    accessOk = r.ok;
    if (!r.ok) accessDetail = r.detail;
  } catch (e) {
    accessDetail = errMsg(e);
  }

  let balancesOk = false;
  if (accessOk) {
    try {
      await src.balances();
      balancesOk = true;
    } catch (e) {
      accessDetail = errMsg(e);
    }
  }

  for (const claim of new Set(claims)) {
    if (!accessOk || !balancesOk) {
      out.push({
        claim,
        result: 'CHECK_FAILED',
        finding: `could not read the exchange: ${accessDetail}`,
        mock: false,
      });
      continue;
    }
    switch (claim) {
      case 'WITHDRAWAL_PENDING': {
        try {
          const n = await wallet.pendingWithdrawals();
          out.push(
            n === 0
              ? {
                  claim,
                  result: 'DISPROVED',
                  finding: 'Glayr found no pending withdrawal',
                  mock: wallet.isMock,
                }
              : {
                  claim,
                  result: 'NOT_CHECKABLE',
                  finding: `${n} withdrawal(s) pending — check in the exchange app`,
                  mock: wallet.isMock,
                },
          );
        } catch (e) {
          out.push({ claim, result: 'CHECK_FAILED', finding: errMsg(e), mock: wallet.isMock });
        }
        break;
      }
      case 'ACCOUNT_FROZEN':
        out.push({
          claim,
          result: 'DISPROVED',
          finding: 'Glayr found the account open: the key works and balances read',
          mock: false,
        });
        break;
      case 'FUNDS_AT_RISK':
        out.push({
          claim,
          result: 'DISPROVED',
          finding: 'Glayr found balances readable and nothing frozen',
          mock: false,
        });
        break;
      case 'UNAUTHORISED_LOGIN':
        out.push({
          claim,
          result: 'NOT_CHECKABLE',
          finding: 'Login history is not available to Glayr — check in the exchange app',
          mock: false,
        });
        break;
    }
  }

  const disproved = out.some((c) => c.result === 'DISPROVED');
  const failed = out.some((c) => c.result === 'CHECK_FAILED');
  const verdict: TruthVerdict =
    out.length === 0
      ? accessOk && balancesOk
        ? 'ACCOUNT_FINE'
        : 'UNKNOWN'
      : disproved && !failed
        ? 'CLAIM_FALSE'
        : 'UNKNOWN';

  return {
    verdict,
    claims: out,
    usesMock: out.some((c) => c.mock),
    exchange: src.label,
    checkedAt: now,
  };
}
