/**
 * Glayr Truth (CLAUDE.md §4 P0-3): check what a message claims about the user's account against the exchange.
 * Glayr can DISPROVE a claim ("Glayr found no pending withdrawal"); it can never prove who is calling.
 *
 * Real on demo: key works, balances readable, open orders. Wallet history (withdrawals/deposits) is mainnet-only,
 * so it comes from a WalletHistoryAdapter; the shipped one is MockWalletHistoryAdapter (labelled MOCK).
 */

export type AccountClaim =
  | 'WITHDRAWAL_PENDING'
  | 'ACCOUNT_FROZEN'
  | 'UNAUTHORISED_LOGIN'
  | 'FUNDS_AT_RISK'
  | 'DEPOSIT_FAILED'
  | 'UNAUTHORISED_POSITION';

export type ClaimResult = 'DISPROVED' | 'NOT_CHECKABLE' | 'CHECK_FAILED';

export type TruthVerdict = 'CLAIM_FALSE' | 'ACCOUNT_FINE' | 'UNKNOWN';

/**
 * How the evidence relates to the claim:
 * CONTRADICTED = evidence disproves it · VERIFIED = evidence supports it · UNVERIFIED = Glayr cannot check it now ·
 * STALE = the exchange is unreachable, so this is the last successful check (kept at most maxStaleMs, with its age).
 */
export type ClaimStatus = 'VERIFIED' | 'CONTRADICTED' | 'UNVERIFIED' | 'STALE';

/** Last successful checks older than this are not reused. */
export const TRUTH_MAX_STALE_MS = 10 * 60_000;

export interface TruthSource {
  readonly label: string;
  checkReady(): Promise<{ ok: true } | { ok: false; reason: string; detail: string }>;
  balances(): Promise<Array<{ ccy: string; availBal: string; eq: string }>>;
  listPending(): Promise<unknown[]>;
  /** Open (leveraged) positions; absent → positions cannot be checked. */
  positions?(): Promise<{ open: number }>;
}

export interface WalletHistoryAdapter {
  readonly isMock: boolean;
  pendingWithdrawals(): Promise<number>;
  /** Deposits that failed or are stuck in the recent history. */
  failedDeposits?(): Promise<number>;
}

/** MOCK: demo/testnet accounts have no withdrawal history API. Always reports none pending. */
export class MockWalletHistoryAdapter implements WalletHistoryAdapter {
  readonly isMock = true;
  async pendingWithdrawals(): Promise<number> {
    return 0;
  }
  async failedDeposits(): Promise<number> {
    return 0;
  }
}

export interface TruthReport {
  verdict: TruthVerdict;
  claims: Array<{
    claim: AccountClaim;
    result: ClaimResult;
    status: ClaimStatus;
    finding: string;
    mock: boolean;
    /** When the evidence was read (older than checkedAt only for STALE). */
    evidenceAt: number;
  }>;
  usesMock: boolean;
  exchange: string;
  checkedAt: number;
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

type ClaimOut = Omit<TruthReport['claims'][number], 'status' | 'evidenceAt'>;

function statusOf(c: ClaimOut): ClaimStatus {
  if (c.result === 'DISPROVED') return 'CONTRADICTED';
  if (
    c.result === 'NOT_CHECKABLE' &&
    ((c.claim === 'WITHDRAWAL_PENDING' && /pending/.test(c.finding)) ||
      (c.claim === 'DEPOSIT_FAILED' && /pending or failed/.test(c.finding)) ||
      (c.claim === 'UNAUTHORISED_POSITION' && /open position/.test(c.finding)))
  ) {
    return 'VERIFIED'; // the account shows what the message claims
  }
  return 'UNVERIFIED';
}

export async function checkClaims(
  claims: readonly AccountClaim[],
  src: TruthSource,
  wallet: WalletHistoryAdapter,
  now: number,
  /** The previous report for this user: reused as STALE when the exchange cannot be read now. */
  previous?: TruthReport,
  maxStaleMs: number = TRUTH_MAX_STALE_MS,
): Promise<TruthReport> {
  const out: ClaimOut[] = [];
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
      case 'DEPOSIT_FAILED': {
        if (!wallet.failedDeposits) {
          out.push({
            claim,
            result: 'NOT_CHECKABLE',
            finding: 'Deposit history is not available',
            mock: wallet.isMock,
          });
          break;
        }
        try {
          const n = await wallet.failedDeposits();
          out.push(
            n === 0
              ? {
                  claim,
                  result: 'DISPROVED',
                  finding: 'Glayr found no failed deposit',
                  mock: wallet.isMock,
                }
              : {
                  claim,
                  result: 'NOT_CHECKABLE',
                  finding: `${n} deposit(s) pending or failed — check in the exchange app`,
                  mock: wallet.isMock,
                },
          );
        } catch (e) {
          out.push({ claim, result: 'CHECK_FAILED', finding: errMsg(e), mock: wallet.isMock });
        }
        break;
      }
      case 'UNAUTHORISED_POSITION': {
        if (!src.positions) {
          out.push({
            claim,
            result: 'NOT_CHECKABLE',
            finding: 'Positions are not available',
            mock: false,
          });
          break;
        }
        try {
          const [p, pending] = await Promise.all([src.positions(), src.listPending()]);
          out.push(
            p.open === 0
              ? {
                  claim,
                  result: 'DISPROVED',
                  finding: `Glayr found no open positions${pending.length ? ` (${pending.length} open order(s) — check they are yours)` : ''}`,
                  mock: false,
                }
              : {
                  claim,
                  result: 'NOT_CHECKABLE',
                  finding: `${p.open} open position(s) — check in the exchange app that they are yours`,
                  mock: false,
                },
          );
        } catch (e) {
          out.push({ claim, result: 'CHECK_FAILED', finding: errMsg(e), mock: false });
        }
        break;
      }
    }
  }

  const disproved = out.some((c) => c.result === 'DISPROVED');
  const failed = out.some((c) => c.result === 'CHECK_FAILED');

  const withStatus: TruthReport['claims'] = out.map((c) => {
    if (
      c.result === 'CHECK_FAILED' &&
      previous &&
      previous.exchange === src.label && // never answer one exchange's claim with another's data
      now - previous.checkedAt <= maxStaleMs
    ) {
      const old = previous.claims.find((p) => p.claim === c.claim && p.status !== 'STALE');
      if (old) {
        const mins = Math.max(1, Math.round((now - old.evidenceAt) / 60_000));
        return {
          ...old,
          status: 'STALE',
          finding: `${old.finding} (as of ${mins} min ago; exchange unreachable now)`,
        };
      }
    }
    return { ...c, status: statusOf(c), evidenceAt: now };
  });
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
    claims: withStatus,
    usesMock: withStatus.some((c) => c.mock),
    exchange: src.label,
    checkedAt: now,
  };
}
