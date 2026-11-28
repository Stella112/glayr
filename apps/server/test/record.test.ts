import { describe, expect, it } from 'vitest';
import { extractTerms, hasTerms, termsSummary, transcriptHash } from '../src/engines/record.ts';

describe('extractTerms', () => {
  it('spoken P2P deal: amount, price per unit, due time', () => {
    const t = extractTerms(
      'So I sell you 25 USDT at 1,580 naira per USDT, payment by tomorrow 5pm.',
    );
    expect(t.amounts).toEqual([{ value: '25', asset: 'USDT' }]);
    expect(t.price).toEqual({ value: '1580 NGN', per: 'USDT' });
    expect(t.due).toBe('tomorrow 5pm');
    expect(termsSummary(t)).toEqual(['25 USDT', 'price 1580 NGN per USDT', 'due tomorrow 5pm']);
  });

  it('written deal with a reference and two amounts', () => {
    const t = extractTerms('Agreed: 0.01 BTC for 250,000 NGN, ref GLAYR-1234, before Friday');
    expect(t.amounts).toEqual([
      { value: '0.01', asset: 'BTC' },
      { value: '250000', asset: 'NGN' },
    ]);
    expect(t.reference).toBe('GLAYR-1234');
    expect(t.due).toBe('Friday');
  });

  it('no numbers → no terms', () => {
    const t = extractTerms('we will talk later about the thing');
    expect(hasTerms(t)).toBe(false);
  });

  it('transcript hash is stable and does not reveal the text', () => {
    expect(transcriptHash('  deal  ')).toBe(transcriptHash('deal'));
    expect(transcriptHash('deal')).toMatch(/^[0-9a-f]{64}$/);
  });
});
