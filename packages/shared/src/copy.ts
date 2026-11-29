/**
 * Every string Glayr shows on the G2 glasses (CLAUDE.md §4): ≤ 4 lines, ≤ 32 characters per line, for a
 * 2-second glance on the 576×288 display. Each function returns the lines of one screen.
 * Mocked data paths append the MOCK tag (CLAUDE.md §1.5).
 */

export const MAX_LINES = 4;
export const MAX_CHARS = 32;
export const MOCK_TAG = 'MOCK';

export type Lines = readonly string[];

/** Character count as the glasses see it (code points, not UTF-16 units). */
export const lineLength = (s: string): number => Array.from(s).length;

/** Throws if a screen breaks the display limits. Used by tests and at render time in dev. */
export function assertFits(lines: Lines): Lines {
  if (lines.length > MAX_LINES)
    throw new Error(`copy has ${lines.length} lines (max ${MAX_LINES})`);
  for (const l of lines) {
    if (lineLength(l) > MAX_CHARS) throw new Error(`copy line too long (${lineLength(l)}): ${l}`);
  }
  return lines;
}

/** Truncate a dynamic value so a line can never overflow. */
export function clip(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max - 1).join('') + '…';
}

const withMock = (lines: string[], mock: boolean): string[] =>
  mock ? [...lines.slice(0, MAX_LINES - 1), MOCK_TAG] : lines;

/** Rounds first so a tiny move never shows as "-0.0%". */
const signedPct = (pct: number): string => {
  const r = Math.round(pct * 10) / 10;
  return r === 0 ? '±0.0%' : `${r > 0 ? '+' : ''}${r.toFixed(1)}%`;
};
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Order NGN 250,000 · 4:12 left"; very large amounts drop " left" to stay within one line. */
function orderLine(amountMinor: number, secondsLeft: number): string {
  const base = `Order ${formatNaira(amountMinor)} · ${formatCountdown(secondsLeft)}`;
  return clip(lineLength(`${base} left`) <= MAX_CHARS ? `${base} left` : base, MAX_CHARS);
}

/** NGN (₦ is not in the glasses font) with thousands separators from kobo. */
export function formatNaira(amountMinor: number): string {
  const naira = Math.floor(amountMinor / 100);
  return `NGN ${naira.toLocaleString('en-US')}`;
}

/** m:ss countdown. */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const copy = {
  pair: (code: string): Lines => [
    'GLAYR · Pair glasses',
    `Code: ${code.slice(0, 3)} ${code.slice(3)}`,
    'Enter it in the Glayr bot',
  ],

  home: (armed: boolean, exchange: string, lastEvent?: string): Lines => [
    armed ? `ARMED · ${clip(exchange, 22)}` : 'DISARMED',
    ...(lastEvent ? [clip(lastEvent, MAX_CHARS)] : []),
  ],

  tradeArmed: (exchange: string): Lines => [
    `ARMED · ${clip(exchange, 22)}`,
    'Orders live while worn',
  ],

  tradeBlocked: (reason: string): Lines => ['BLOCKED · not armed', clip(reason, MAX_CHARS)],

  tradeAway: (cancelled: number): Lines => [`AWAY · ${plural(cancelled, 'order')} cancelled`],

  awayReport: (r: {
    asset: string;
    pricePct?: number;
    cancelled: number;
    positionsOpen: number;
    /** Leveraged positions only: distance to the nearest liquidation, % of mark price. */
    liquidationDistancePct?: number;
    /** Explicit re-arm: the last line asks for a hold. */
    needsRearm?: boolean;
  }): Lines => [
    r.pricePct === undefined
      ? `Back · ${clip(r.asset, 10)}`
      : `Back · ${clip(r.asset, 10)} ${signedPct(r.pricePct)}`,
    `${plural(r.cancelled, 'order')} cancelled`,
    r.positionsOpen === 0
      ? 'No open positions · safe'
      : r.liquidationDistancePct !== undefined
        ? clip(`Liquidation ${r.liquidationDistancePct.toFixed(1)}% away`, MAX_CHARS)
        : `${plural(r.positionsOpen, 'position')} open`,
    ...(r.needsRearm ? ['Disarmed · Hold: re-arm'] : []),
  ],

  guardAlert: (brand: string | undefined, headline: string): Lines => [
    `! Fake ${clip(brand ?? 'support', 14)} support`,
    clip(headline, MAX_CHARS),
    'Tap: block · Hold: SOS',
  ],

  truthNoWithdrawal: (walletHistoryMock: boolean): Lines =>
    withMock(['Glayr found no', 'pending withdrawal'], walletHistoryMock),

  truthAccountFine: (): Lines => ['Glayr found nothing wrong', 'Your account is fine'],

  truthClaimFalse: (mock: boolean): Lines =>
    withMock(['Claim false · Scam', 'Glayr checked your exchange'], mock),

  releaseOrder: (amountMinor: number, secondsLeft: number): Lines => [
    orderLine(amountMinor, secondsLeft),
  ],

  releasePaid: (nameIsMock: boolean): Lines =>
    withMock(['PAID · name matches', 'Hold to release'], nameIsMock),

  releaseNoMoney: (): Lines => ["NO MONEY · don't release", 'No credit from the bank'],

  releaseNameMismatch: (): Lines => ['PAID · WRONG NAME', "Third-party · don't release"],

  /** Exact amount, payer name close but not clear: a person must look (approve in Telegram). */
  releaseNameReview: (approved: boolean): Lines =>
    approved
      ? ['PAID · name approved', 'Hold to release']
      : ['NAME UNCLEAR · check names', 'Approve in Telegram first'],

  releasePartial: (): Lines => ['AMOUNT WRONG', "Don't release"],

  releaseReusedRef: (): Lines => ['REUSED REFERENCE', "Old payment · don't release"],

  releaseDone: (mock: boolean): Lines => withMock(['RELEASED', 'Receipt sent to Telegram'], mock),

  sosSent: (): Lines => ['SOS SENT', 'Trusted contact alerted'],

  sosNoContact: (): Lines => ['NO TRUSTED CONTACT', 'Set one with /contact'],

  /**
   * Glayr Meet (P1-5). `amount` and `from` arrive pre-formatted ("25", "0x1111…2222").
   * State lines follow CLAUDE.md: "Arrived · final · right sender" / "Not final yet (2/12)" / "Wrong sender".
   */
  meet: (
    amount: string,
    from: string,
    s:
      | { state: 'WAITING' }
      | { state: 'NOT_FINAL'; confirmations: number; required: number }
      | { state: 'FINAL' }
      | { state: 'WRONG_SENDER' }
      | { state: 'WRONG_AMOUNT'; got: string }
      | { state: 'PARTIAL'; owed: string },
  ): Lines => {
    const head = clip(`MEET · ${amount} tUSDT`, MAX_CHARS);
    switch (s.state) {
      case 'WAITING':
        return [head, 'Waiting for payment', clip(`From ${from}`, MAX_CHARS), 'BSC testnet'];
      case 'NOT_FINAL':
        return [
          head,
          `Not final yet (${s.confirmations}/${s.required})`,
          "Don't hand over yet",
          'BSC testnet',
        ];
      case 'FINAL':
        return [head, 'Arrived · final · right sender', 'OK to hand over', 'BSC testnet'];
      case 'WRONG_SENDER':
        return [head, 'Wrong sender', clip(`Expected ${from}`, MAX_CHARS), 'BSC testnet'];
      case 'PARTIAL':
        return [
          head,
          'Part paid',
          clip(`${s.owed} tUSDT still owed`, MAX_CHARS),
          "Don't hand over yet",
        ];
      case 'WRONG_AMOUNT':
        return [
          head,
          clip(`Wrong amount: ${s.got} tUSDT`, MAX_CHARS),
          "Don't hand over",
          'BSC testnet',
        ];
    }
  },

  /** Guard + Truth on one card: the claim and Glayr's finding in a single glance. */
  guardWithTruth: (brand: string | undefined, finding: string, mock: boolean): Lines => [
    `! Fake ${clip(brand ?? 'support', 14)} support`,
    clip(finding, MAX_CHARS),
    'Tap: block · Hold: SOS',
    ...(mock ? [MOCK_TAG] : []),
  ],

  truthUnknown: (): Lines => ['Glayr could not check', 'Check in the exchange app'],

  markedScam: (): Lines => ['MARKED AS SCAM', 'Block them in Telegram', 'Evidence saved'],

  /** Big-order confirmation (Trade): a deliberate hold places it; nothing happens on its own. */
  orderConfirm: (
    side: 'buy' | 'sell',
    size: string,
    asset: string,
    price: string,
    usd: string,
  ): Lines => [
    clip(`CONFIRM ${side.toUpperCase()} ${size} ${asset}`, MAX_CHARS),
    clip(`@ ${price} = $${usd}`, MAX_CHARS),
    'Hold ring + temple to place',
    'Double tap: cancel',
  ],

  /** Two-key confirm: the press source is unknown, so the hold does not count. */
  orderWhichKey: (): Lines => ['KEY NOT RECOGNISED', 'Hold ring, then temple', 'Within 3 s'],

  /** Two-key confirm: one key held, the other still needed within 3 s. */
  orderSecondKey: (have: 'ring' | 'temple'): Lines => [
    have === 'ring' ? 'RING OK' : 'TEMPLE OK',
    have === 'ring' ? 'Now hold the temple' : 'Now hold the ring',
    'Within 3 s',
  ],

  orderDone: (placed: boolean, detail: string): Lines => [
    placed ? 'ORDER PLACED' : 'ORDER NOT PLACED',
    clip(detail, MAX_CHARS),
    'Live only while worn',
  ],

  /** Glayr Watch (P1-2): new phishing sites on the public lists. The example is defanged ("[.]"). */
  /** Glayr Event: a market-moving term was heard. `cancelled` is set only when Trade was armed. */
  marketEvent: (
    term: string,
    asset: string,
    price: number | undefined,
    cancelled?: number,
  ): Lines => [
    clip(`EVENT · ${term}`, MAX_CHARS),
    price !== undefined
      ? clip(`${asset} ${price.toLocaleString('en-US')}`, MAX_CHARS)
      : `${asset} price n/a`,
    cancelled !== undefined
      ? clip(`Paused · ${plural(cancelled, 'order')} off`, MAX_CHARS)
      : 'Trade not armed',
    cancelled !== undefined ? 'Stops kept · Hold: re-arm' : 'Double tap: back',
  ],

  /** Glayr Record: listening for the terms of a deal. */
  recording: (): Lines => ['RECORDING DEAL', 'Say amount, price, due time', 'Double tap: stop'],

  /** Glayr Record: terms found, the wearer confirms with a hold. */
  recordConfirm: (summary: readonly string[]): Lines => [
    'RECORD · confirm terms',
    clip(summary[0] ?? 'No terms found', MAX_CHARS),
    clip(summary.slice(1).join(' · ') || ' ', MAX_CHARS),
    'Hold: confirm · 2x tap: drop',
  ],

  /** Glayr Watch: an official exchange announcement that matters for money safety. */
  watchNews: (source: string, title: string): Lines => {
    // Fill line 1 with whole words up to 32 chars; the rest goes on line 2 (clipped).
    let first = '';
    let rest = '';
    for (const w of title.split(' ').filter(Boolean)) {
      if (!rest && lineLength(first ? `${first} ${w}` : w) <= MAX_CHARS)
        first = first ? `${first} ${w}` : w;
      else rest = rest ? `${rest} ${w}` : w;
    }
    return [
      clip(`WATCH · ${source} notice`, MAX_CHARS),
      clip(first || title, MAX_CHARS),
      ...(rest ? [clip(rest, MAX_CHARS)] : []),
      'Double tap: back',
    ];
  },

  watchAlert: (added: number, example?: string): Lines => [
    'WATCH · new scam sites',
    clip(`${added.toLocaleString('en-US')} added to the lists`, MAX_CHARS),
    example ? clip(`e.g. ${example.replace(/\./g, '[.]')}`, MAX_CHARS) : 'Links to them: HIGH risk',
    'Double tap: back',
  ],

  /**
   * Release order card: order line first, then the payment state. While orders come from the Bybit P2P
   * mock (`mock`), the card always ends with the MOCK tag (CLAUDE.md §1.5).
   */
  releaseCard: (amountMinor: number, secondsLeft: number, state: Lines, mock = true): Lines => {
    const body = state.filter((l) => l !== MOCK_TAG);
    return mock
      ? [orderLine(amountMinor, secondsLeft), ...body.slice(0, MAX_LINES - 2), MOCK_TAG]
      : [orderLine(amountMinor, secondsLeft), ...body.slice(0, MAX_LINES - 1)];
  },

  releaseWaiting: (): Lines => ['Waiting for payment', 'Tap: check · Hold: release'],

  releaseRefused: (verdict: string, mock = true): Lines =>
    withMock(['NOT RELEASED', clip(verdict, MAX_CHARS)], mock),

  offline: (): Lines => ['GLAYR · offline', 'Reconnecting to server…'],

  connecting: (): Lines => ['GLAYR', 'Connecting…'],
} as const;
