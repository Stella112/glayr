/**
 * Glayr Meet (CLAUDE.md P1-5): an in-person seller waits for a tUSDT payment on BSC testnet. The glasses say
 * "Arrived · final · right sender" only when a transfer of the exact amount, from the agreed address, has
 * MEET_CONFIRMATIONS blocks on top. Pure logic: the chain reading happens in @glayr/adapters (BscTestnetReader).
 */
export type MeetState = 'WAITING' | 'NOT_FINAL' | 'FINAL' | 'WRONG_SENDER' | 'WRONG_AMOUNT';

export interface SeenTransfer {
  from: string;
  to: string;
  value: bigint;
  txHash: string;
  blockNumber: bigint;
}

export interface MeetSession {
  amount: bigint; // token base units (6 decimals)
  expectedFrom: string;
  to: string;
  startBlock: bigint;
  required: number;
  state: MeetState;
  match?: SeenTransfer;
  confirmations?: number;
  other?: SeenTransfer; // a transfer that did not qualify (wrong sender / amount)
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const isAddress = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s);

/** "25" → 25_000_000n; up to 6 decimals; undefined when not a positive amount. */
export function parseTokenAmount(s: string, decimals = 6): bigint | undefined {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(s.trim());
  if (!m || (m[2]?.length ?? 0) > decimals) return undefined;
  const v =
    BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt((m[2] ?? '').padEnd(decimals, '0') || '0');
  return v > 0n ? v : undefined;
}

export function formatTokenAmount(v: bigint, decimals = 6): string {
  const whole = v / 10n ** BigInt(decimals);
  const frac = (v % 10n ** BigInt(decimals)).toString().padStart(decimals, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac.slice(0, 2)}` : whole.toString();
}

export function startMeet(
  amount: bigint,
  expectedFrom: string,
  to: string,
  startBlock: bigint,
  required: number,
): MeetSession {
  if (!isAddress(expectedFrom) || !isAddress(to)) throw new Error('bad address');
  return {
    amount,
    expectedFrom,
    to,
    startBlock,
    required: Math.max(1, required),
    state: 'WAITING',
  };
}

/** Pure: next session state from every transfer to `to` seen since the start, and the chain head. */
export function observeMeet(
  s: MeetSession,
  transfers: readonly SeenTransfer[],
  head: bigint,
): MeetSession {
  const mine = transfers.filter((t) => same(t.to, s.to) && t.blockNumber >= s.startBlock);
  const right = mine.find((t) => same(t.from, s.expectedFrom) && t.value === s.amount);
  if (right) {
    const confirmations = Number(head - right.blockNumber + 1n);
    return {
      ...s,
      match: right,
      confirmations: Math.max(0, confirmations),
      state: confirmations >= s.required ? 'FINAL' : 'NOT_FINAL',
    };
  }
  const fromRight = mine.find((t) => same(t.from, s.expectedFrom));
  if (fromRight) return { ...s, other: fromRight, state: 'WRONG_AMOUNT' };
  const anyOther = mine[0];
  if (anyOther) return { ...s, other: anyOther, state: 'WRONG_SENDER' };
  return { ...s, state: 'WAITING' };
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
