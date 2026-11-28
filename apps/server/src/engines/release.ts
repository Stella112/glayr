/**
 * Glayr Release (P0-4): decide whether a P2P seller may release crypto for an order, based on the real
 * credits received. Pure — no DB, no I/O. The DB-backed ledger implements `CreditLedger` elsewhere.
 * Only `PAID_MATCH` allows a release; every other verdict means "do not release".
 */
import { NAME_MATCH_THRESHOLD_DEFAULT, nameSimilarity, normalizeName } from './nameMatch.ts';

export type ReleaseVerdict =
  | 'PAID_MATCH'
  | 'PAID_NAME_MISMATCH'
  /** Exact amount, but the payer name is close-not-equal: a person must look before release. */
  | 'NAME_REVIEW'
  | 'PARTIAL'
  | 'NO_CREDIT'
  | 'REUSED_REF';

/** Scores in [NAME_REVIEW_FLOOR, threshold) are ambiguous and go to manual review instead of a flat "no". */
export const NAME_REVIEW_FLOOR = 0.8;

/** Same full name part (≥ 3 letters, e.g. the same surname): could be a relative paying, so a person decides. */
export function sharesNamePart(a: string, b: string): boolean {
  const ta = new Set(
    normalizeName(a)
      .split(' ')
      .filter((t) => t.length >= 3),
  );
  return normalizeName(b)
    .split(' ')
    .some((t) => t.length >= 3 && ta.has(t));
}

export interface P2POrder {
  externalId: string;
  amountMinor: number;
  currency: string;
  buyerRealName: string;
  /** ms since epoch */
  createdAt: number;
}

export interface Credit {
  provider: 'paystack';
  reference: string;
  amountMinor: number;
  currency: string;
  senderName: string;
  senderNameIsMock: boolean;
  narration?: string;
  /** ms since epoch */
  receivedAt: number;
}

export interface CreditLedger {
  /** The order externalId that already consumed this credit reference, if any. */
  consumedBy(reference: string): string | undefined;
  narrationSeen(narration: string): boolean;
}

export interface ReleaseResult {
  verdict: ReleaseVerdict;
  credit?: Credit;
  nameScore?: number;
  reasons: string[];
  senderNameIsMock: boolean;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function isMinorAmount(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

function isTime(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function sameCurrency(a: string, b: string): boolean {
  return a.trim().toUpperCase() === b.trim().toUpperCase();
}

function validCredit(c: unknown): c is Credit {
  if (typeof c !== 'object' || c === null) return false;
  const x = c as Partial<Credit>;
  return (
    isNonEmptyString(x.reference) &&
    isMinorAmount(x.amountMinor) &&
    isNonEmptyString(x.currency) &&
    typeof x.senderName === 'string' &&
    isTime(x.receivedAt)
  );
}

function noCredit(reasons: string[]): ReleaseResult {
  return { verdict: 'NO_CREDIT', reasons, senderNameIsMock: false };
}

function withCredit(
  verdict: ReleaseVerdict,
  credit: Credit,
  reasons: string[],
  nameScore?: number,
): ReleaseResult {
  const r: ReleaseResult = {
    verdict,
    credit,
    reasons,
    senderNameIsMock: credit.senderNameIsMock === true,
  };
  if (nameScore !== undefined) r.nameScore = nameScore;
  return r;
}

/** Returns a reason string if the credit is a reuse for this order, else undefined. */
function reuseReason(order: P2POrder, credit: Credit, ledger: CreditLedger): string | undefined {
  const consumer = ledger.consumedBy(credit.reference);
  if (consumer !== undefined && consumer !== order.externalId) {
    return `reference ${credit.reference} already used for order ${consumer}`;
  }
  // The same credit re-checked for the order that consumed it is not reuse; its own narration is
  // expected to be in the ledger already.
  if (consumer === order.externalId) return undefined;
  if (isNonEmptyString(credit.narration) && ledger.narrationSeen(credit.narration)) {
    return `narration "${credit.narration}" was seen on an earlier payment`;
  }
  return undefined;
}

export function matchCredit(
  order: P2POrder,
  credits: readonly Credit[],
  ledger: CreditLedger,
  threshold: number = NAME_MATCH_THRESHOLD_DEFAULT,
): ReleaseResult {
  try {
    if (
      typeof order !== 'object' ||
      order === null ||
      !isNonEmptyString(order.externalId) ||
      !isMinorAmount(order.amountMinor) ||
      order.amountMinor === 0 ||
      !isNonEmptyString(order.currency) ||
      !isTime(order.createdAt)
    ) {
      return noCredit(['invalid order data, cannot check payment']);
    }
    const th =
      typeof threshold === 'number' && Number.isFinite(threshold)
        ? threshold
        : NAME_MATCH_THRESHOLD_DEFAULT;
    const list: readonly unknown[] = Array.isArray(credits) ? credits : [];

    const candidates = list
      .filter(validCredit)
      .filter((c) => sameCurrency(c.currency, order.currency) && c.receivedAt >= order.createdAt);

    if (candidates.length === 0) {
      return noCredit(['no payment received for this order']);
    }

    for (const c of candidates) {
      const why = reuseReason(order, c, ledger);
      if (why !== undefined)
        return withCredit('REUSED_REF', c, [why, 'payment proof reused, do not release']);
    }

    const exact = candidates.filter((c) => c.amountMinor === order.amountMinor);
    if (exact.length === 0) {
      const closest = [...candidates].sort(
        (a, b) =>
          Math.abs(a.amountMinor - order.amountMinor) - Math.abs(b.amountMinor - order.amountMinor),
      )[0] as Credit;
      const reasons =
        closest.amountMinor < order.amountMinor
          ? [
              `received ${closest.amountMinor} of ${order.amountMinor} (minor units)`,
              'amount differs from order',
            ]
          : [
              `received ${closest.amountMinor}, order is ${order.amountMinor} (minor units)`,
              'amount differs from order',
            ];
      return withCredit('PARTIAL', closest, reasons);
    }

    let best = exact[0] as Credit;
    let bestScore = nameSimilarity(best.senderName, order.buyerRealName);
    for (const c of exact.slice(1)) {
      const s = nameSimilarity(c.senderName, order.buyerRealName);
      if (s > bestScore) {
        best = c;
        bestScore = s;
      }
    }

    const mockNote = best.senderNameIsMock
      ? ['payer name is MOCK (from payment customer record)']
      : [];
    if (bestScore >= th) {
      return withCredit(
        'PAID_MATCH',
        best,
        [
          'exact amount received after order creation',
          `payer name matches buyer (${bestScore.toFixed(2)})`,
          ...mockNote,
        ],
        bestScore,
      );
    }
    if (bestScore >= NAME_REVIEW_FLOOR || sharesNamePart(best.senderName, order.buyerRealName)) {
      return withCredit(
        'NAME_REVIEW',
        best,
        [
          'exact amount received',
          `payer name is close to the buyer's but not a clear match (${bestScore.toFixed(2)})`,
          'review the names before releasing',
          ...mockNote,
        ],
        bestScore,
      );
    }
    return withCredit(
      'PAID_NAME_MISMATCH',
      best,
      [
        'exact amount received',
        `payer name does not match buyer (${bestScore.toFixed(2)} < ${th})`,
        'third-party payer, do not release',
        ...mockNote,
      ],
      bestScore,
    );
  } catch {
    return noCredit(['could not check payment (internal error), do not release']);
  }
}
