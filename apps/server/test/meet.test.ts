import { describe, expect, it } from 'vitest';
import {
  formatTokenAmount,
  observeMeet,
  parseTokenAmount,
  shortAddr,
  startMeet,
  type SeenTransfer,
} from '../src/engines/meet.ts';

const PAYER = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const ME = '0x3333333333333333333333333333333333333333';
const s0 = startMeet(25_000_000n, PAYER, ME, 100n, 12);
const tx = (o: Partial<SeenTransfer>): SeenTransfer => ({
  from: PAYER,
  to: ME,
  value: 25_000_000n,
  txHash: '0xabc',
  blockNumber: 105n,
  ...o,
});

describe('Meet state', () => {
  it('waits until something arrives', () => {
    expect(observeMeet(s0, [], 110n).state).toBe('WAITING');
  });
  it('right sender + amount but few confirmations → NOT_FINAL with a count', () => {
    const s = observeMeet(s0, [tx({})], 106n);
    expect(s).toMatchObject({ state: 'NOT_FINAL', confirmations: 2 });
  });
  it('becomes FINAL at the required confirmations', () => {
    expect(observeMeet(s0, [tx({})], 116n)).toMatchObject({ state: 'FINAL', confirmations: 12 });
  });
  it('address case does not matter', () => {
    expect(
      observeMeet(s0, [tx({ from: PAYER.toUpperCase().replace('0X', '0x') })], 116n).state,
    ).toBe('FINAL');
  });
  it('payment from another wallet → WRONG_SENDER', () => {
    expect(observeMeet(s0, [tx({ from: OTHER })], 200n)).toMatchObject({ state: 'WRONG_SENDER' });
  });
  it('right sender, too little → PARTIAL with the amount still owed', () => {
    expect(observeMeet(s0, [tx({ value: 20_000_000n })], 200n)).toMatchObject({
      state: 'PARTIAL',
      paid: 20_000_000n,
      outstanding: 5_000_000n,
    });
  });
  it('paid in two parts → final once the completing part has the confirmations', () => {
    const parts = [
      tx({ value: 20_000_000n, blockNumber: 101n }),
      tx({ value: 5_000_000n, blockNumber: 110n }),
    ];
    expect(observeMeet(s0, parts, 115n)).toMatchObject({ state: 'NOT_FINAL', confirmations: 6 });
    expect(observeMeet(s0, parts, 121n)).toMatchObject({
      state: 'FINAL',
      paid: 25_000_000n,
      outstanding: 0n,
    });
  });
  it('a correct payment wins over an earlier wrong one', () => {
    const s = observeMeet(
      s0,
      [tx({ from: OTHER, blockNumber: 101n }), tx({ blockNumber: 103n })],
      120n,
    );
    expect(s.state).toBe('FINAL');
  });
  it('ignores transfers before the meet started or to someone else', () => {
    expect(observeMeet(s0, [tx({ blockNumber: 99n }), tx({ to: OTHER })], 200n).state).toBe(
      'WAITING',
    );
  });
  it('refuses bad addresses', () => {
    expect(() => startMeet(1n, '0x12', ME, 1n, 12)).toThrow();
  });
});

describe('amounts', () => {
  it.each([
    ['25', 25_000_000n],
    ['0.5', 500_000n],
    ['1.000001', 1_000_001n],
  ])('parses %s', (a, v) => expect(parseTokenAmount(a)).toBe(v));
  it.each([['0'], ['-1'], ['1.0000001'], ['abc'], ['']])('rejects %s', (a) =>
    expect(parseTokenAmount(a)).toBeUndefined(),
  );
  it('formats for the glasses', () => {
    expect(formatTokenAmount(25_000_000n)).toBe('25');
    expect(formatTokenAmount(1_500_000n)).toBe('1.5');
    expect(shortAddr(PAYER)).toBe('0x1111…1111');
  });
});
