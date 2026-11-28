import { describe, expect, it } from 'vitest';
import {
  MAX_CHARS,
  MAX_LINES,
  MOCK_TAG,
  assertFits,
  clip,
  copy,
  formatCountdown,
  formatNaira,
  lineLength,
} from '../src/copy.ts';

// Worst-case inputs: longest realistic values for every dynamic field.
const LONG = 'Telegram Wallet Exchange Demo Name';
const screens: Record<string, readonly string[]> = {
  pair: copy.pair('123456'),
  homeArmed: copy.home(true, LONG, 'Guard: fake support blocked at 14:02 today'),
  homeDisarmed: copy.home(false, 'OKX demo'),
  tradeArmed: copy.tradeArmed(LONG),
  tradeBlocked: copy.tradeBlocked('Wear detection is off — Glayr never fails open'),
  tradeAway1: copy.tradeAway(1),
  tradeAway99: copy.tradeAway(99),
  awayReport: copy.awayReport({
    asset: 'BTC-USDT-SWAP',
    pricePct: -12.345,
    cancelled: 99,
    positionsOpen: 12,
  }),
  awayReportNoPrice: copy.awayReport({ asset: 'BTC', cancelled: 0, positionsOpen: 0 }),
  guardAlert: copy.guardAlert('Telegram Wallet', 'Staff never DM first — this is a script'),
  guardAlertNoBrand: copy.guardAlert(undefined, 'Asks for your seed phrase'),
  truthNoWithdrawal: copy.truthNoWithdrawal(true),
  truthAccountFine: copy.truthAccountFine(),
  truthClaimFalse: copy.truthClaimFalse(true),
  releaseOrder: copy.releaseOrder(99_999_999_99, 59 * 60 + 59),
  releasePaid: copy.releasePaid(true),
  releaseNoMoney: copy.releaseNoMoney(),
  releaseNameMismatch: copy.releaseNameMismatch(),
  releasePartial: copy.releasePartial(),
  releaseReusedRef: copy.releaseReusedRef(),
  releaseDone: copy.releaseDone(true),
  sosSent: copy.sosSent(),
  sosNoContact: copy.sosNoContact(),
  meetWaiting: copy.meet('999999999999.99', '0x1111…2222', { state: 'WAITING' }),
  meetNotFinal: copy.meet('25', '0x1111…2222', {
    state: 'NOT_FINAL',
    confirmations: 11,
    required: 12,
  }),
  meetFinal: copy.meet('25', '0x1111…2222', { state: 'FINAL' }),
  meetWrongSender: copy.meet('25', '0x1111…2222', { state: 'WRONG_SENDER' }),
  meetPartial: copy.meet('25', '0x1111…2222', { state: 'PARTIAL', owed: '999999999999.99' }),
  meetWrongAmount: copy.meet('25', '0x1111…2222', { state: 'WRONG_AMOUNT', got: '999999999.99' }),
  guardWithTruth: copy.guardWithTruth('Telegram Wallet', 'Glayr found no pending withdrawal', true),
  truthUnknown: copy.truthUnknown(),
  markedScam: copy.markedScam(),
  marketEventArmed: copy.marketEvent('jobs report', 'BTC', 123456789.12, 12),
  marketEventIdle: copy.marketEvent('interest rate', 'BTC', undefined),
  recording: copy.recording(),
  recordConfirm: copy.recordConfirm([
    '1,000,000,000 USDT',
    'price 99999999 NGN per USDT',
    'due tomorrow 11:30 pm',
    'ref GLAYR-12345678901234567890',
  ]),
  recordConfirmEmpty: copy.recordConfirm([]),
  watchNews: copy.watchNews(
    'OKX',
    'OKX to delist DORA, ICX, STORJ, ZEUS and ELF spot trading pairs and more pairs after that',
  ),
  watchNewsLongWord: copy.watchNews('OKX', 'Supercalifragilisticexpialidociousannouncementtitle'),
  orderConfirmLong: copy.orderConfirm(
    'sell',
    '123456.12345678',
    'BTC',
    '1,234,567.1',
    '999999999999',
  ),
  orderDoneLong: copy.orderDone(false, 'Exchange error: insufficient balance for this order'),
  watchAlert: copy.watchAlert(1_234_567, 'very-long-phishing-subdomain.example-scam-site.com'),
  watchAlertNoExample: copy.watchAlert(12),
  releaseCardMismatch: copy.releaseCard(99_999_999_99, 3599, copy.releaseNameMismatch()),
  releaseCardPaidMock: copy.releaseCard(25_000_000, 252, copy.releasePaid(true)),
  releaseCardWaiting: copy.releaseCard(25_000_000, 900, copy.releaseWaiting()),
  releaseRefused: copy.releaseRefused('PAID_NAME_MISMATCH and some extra words'),
  offline: copy.offline(),
  connecting: copy.connecting(),
};

describe('glasses copy fits the G2 display', () => {
  it.each(Object.entries(screens))('%s', (_name, lines) => {
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(MAX_LINES);
    for (const l of lines) expect(lineLength(l), l).toBeLessThanOrEqual(MAX_CHARS);
    expect(() => assertFits(lines)).not.toThrow();
  });
});

describe('copy content', () => {
  it('uses the spec wording', () => {
    expect(copy.tradeArmed('OKX demo')[0]).toBe('ARMED · OKX demo');
    expect(copy.tradeAway(2)[0]).toBe('AWAY · 2 orders cancelled');
    expect(copy.tradeAway(1)[0]).toBe('AWAY · 1 order cancelled');
    expect(copy.guardAlert('Bybit', 'Staff never DM first')).toEqual([
      '! Fake Bybit support',
      'Staff never DM first',
      'Tap: block · Hold: SOS',
    ]);
    expect(copy.releaseOrder(250_000_00, 252)[0]).toBe('Order NGN 250,000 · 4:12 left');
    expect(copy.releasePaid(false)[0]).toBe('PAID · name matches');
    expect(copy.releaseNoMoney()[0]).toBe("NO MONEY · don't release");
  });

  it('phrases Truth as "Glayr found no …" and tags mocks', () => {
    expect(copy.truthNoWithdrawal(false)).toEqual(['Glayr found no', 'pending withdrawal']);
    expect(copy.truthNoWithdrawal(true).at(-1)).toBe(MOCK_TAG);
    expect(copy.releasePaid(true).at(-1)).toBe(MOCK_TAG);
  });

  it('away report signs the price change', () => {
    expect(copy.awayReport({ asset: 'BTC', pricePct: -4, cancelled: 2, positionsOpen: 0 })).toEqual(
      ['Back · BTC -4.0%', '2 orders cancelled', 'No open positions · safe'],
    );
    expect(
      copy.awayReport({ asset: 'BTC', pricePct: 1.25, cancelled: 0, positionsOpen: 1 })[0],
    ).toBe('Back · BTC +1.3%');
  });
});

describe('price change sign', () => {
  it('never shows -0.0%', () => {
    const pct = (p: number) =>
      copy.awayReport({ asset: 'BTC', pricePct: p, cancelled: 0, positionsOpen: 0 })[0];
    expect(pct(-0.01)).toBe('Back · BTC ±0.0%');
    expect(pct(0.04)).toBe('Back · BTC ±0.0%');
    expect(pct(-0.06)).toBe('Back · BTC -0.1%');
  });
});

describe('helpers', () => {
  it('formats naira and countdowns', () => {
    expect(formatNaira(25_000_000)).toBe('NGN 250,000');
    expect(formatNaira(99)).toBe('NGN 0');
    expect(formatCountdown(252)).toBe('4:12');
    expect(formatCountdown(-5)).toBe('0:00');
  });
  it('clips by code points', () => {
    expect(clip('abcdef', 4)).toBe('abc…');
    expect(lineLength(clip('⚠⚠⚠⚠⚠', 3))).toBe(3);
    expect(clip('ok', 5)).toBe('ok');
  });
  it('assertFits rejects oversize copy', () => {
    expect(() => assertFits(['a', 'b', 'c', 'd', 'e'])).toThrow(/lines/);
    expect(() => assertFits(['x'.repeat(33)])).toThrow(/too long/);
  });
});

describe('Release order card (Bybit P2P is MOCK)', () => {
  const states = {
    waiting: copy.releaseWaiting(),
    noMoney: copy.releaseNoMoney(),
    paidMock: copy.releasePaid(true),
    paidReal: copy.releasePaid(false),
    mismatch: copy.releaseNameMismatch(),
    partial: copy.releasePartial(),
    reused: copy.releaseReusedRef(),
  };
  it.each(Object.entries(states))('%s: order line, state, MOCK last, fits', (_n, state) => {
    const card = copy.releaseCard(25_000_000, 252, state);
    expect(card[0]).toBe('Order NGN 250,000 · 4:12 left');
    expect(card[1]).toBe(state[0]);
    expect(card.at(-1)).toBe(MOCK_TAG);
    expect(card.filter((l) => l === MOCK_TAG)).toHaveLength(1);
    expect(() => assertFits(card)).not.toThrow();
  });
  it('mismatch keeps the do-not-release instruction', () => {
    expect(copy.releaseCard(25_000_000, 252, copy.releaseNameMismatch())).toEqual([
      'Order NGN 250,000 · 4:12 left',
      'PAID · WRONG NAME',
      "Third-party · don't release",
      'MOCK',
    ]);
  });
});

describe('watchAlert', () => {
  it('defangs the example and keeps the count', () => {
    expect(copy.watchAlert(1234, 'bad.com')).toEqual([
      'WATCH · new scam sites',
      '1,234 added to the lists',
      'e.g. bad[.]com',
      'Double tap: back',
    ]);
  });
});

describe('watchNews', () => {
  it('wraps a title over two lines on word boundaries', () => {
    expect(
      copy.watchNews('OKX', 'OKX to delist DORA, ICX, STORJ, ZEUS and ELF spot trading pairs'),
    ).toEqual([
      'WATCH · OKX notice',
      'OKX to delist DORA, ICX, STORJ,',
      'ZEUS and ELF spot trading pairs',
      'Double tap: back',
    ]);
  });
});
