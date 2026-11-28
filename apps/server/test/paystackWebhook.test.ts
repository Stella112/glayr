import { describe, expect, it } from 'vitest';
import { parseChargeSuccess } from '../src/paystackWebhook.ts';

// Shape of the documented "Transaction Successful" sample (synthetic values).
const sample = (over: Record<string, unknown> = {}, authOver: Record<string, unknown> = {}) =>
  JSON.stringify({
    event: 'charge.success',
    data: {
      status: 'success',
      reference: 'T-REF-1',
      amount: 25_000_000,
      currency: 'NGN',
      paid_at: '2026-11-27T12:00:00.000Z',
      customer: { first_name: 'Ada', last_name: 'Okafor', email: 'buyer@example.com' },
      authorization: { channel: 'card', ...authOver },
      ...over,
    },
  });

describe('parseChargeSuccess', () => {
  it('card payment → name from customer record, MOCK', () => {
    expect(parseChargeSuccess(sample())).toEqual({
      provider: 'paystack',
      reference: 'T-REF-1',
      amountMinor: 25_000_000,
      currency: 'NGN',
      senderName: 'Ada Okafor',
      senderNameIsMock: true,
      receivedAt: Date.parse('2026-11-27T12:00:00.000Z'),
    });
  });

  it('bank transfer → real sender_name and narration', () => {
    const c = parseChargeSuccess(
      sample({}, { sender_name: 'ADA C OKAFOR', narration: 'NIP: ADA C OKAFOR 123' }),
    )!;
    expect(c.senderName).toBe('ADA C OKAFOR');
    expect(c.senderNameIsMock).toBe(false);
    expect(c.narration).toBe('NIP: ADA C OKAFOR 123');
  });

  it.each([
    ['other events', JSON.stringify({ event: 'transfer.success', data: {} })],
    ['failed status', sample({ status: 'failed' })],
    ['missing reference', sample({ reference: '' })],
    ['non-integer amount', sample({ amount: '25000.5' })],
    ['zero amount', sample({ amount: 0 })],
    ['bad date', sample({ paid_at: 'yesterday' })],
    ['no name at all', sample({ customer: {} })],
    ['not JSON', 'nope'],
  ])('ignores %s', (_n, body) => {
    expect(parseChargeSuccess(body)).toBeNull();
  });
});
