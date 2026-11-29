import { describe, expect, it } from 'vitest';
import { parseReceiptLine, receiptWidgetHtml, withStarRating } from '../src/bot.ts';
import { detectScam } from '../src/engines/guard.ts';

const ctx = { blocklistDomains: new Set<string>(), verifiedOfficialUsernames: new Set<string>() };

describe('Guard: negative Telegram Star rating', () => {
  const base = { text: 'Hi, can we talk about the order?', forwardedPrivateDm: true };
  it('a negative level is a signal; zero or positive is not', () => {
    const neg = detectScam({ ...base, sender: { userId: 5, username: 'x', ratingLevel: -2 } }, ctx);
    expect(neg.codes).toContain('NEGATIVE_RATING');
    expect(neg.risk).toBe('MEDIUM');
    const ok = detectScam({ ...base, sender: { userId: 5, username: 'x', ratingLevel: 3 } }, ctx);
    expect(ok.codes).not.toContain('NEGATIVE_RATING');
  });
  it('with a staff claim it makes the message HIGH risk', () => {
    const r = detectScam(
      {
        text: 'Hello, this is Bybit support.',
        forwardedPrivateDm: false,
        sender: { userId: 5, username: 'helpdesk', ratingLevel: -1 },
      },
      ctx,
    );
    expect(r.risk).toBe('HIGH');
  });
  it('withStarRating reads getChat().rating.level and never throws', async () => {
    expect(
      await withStarRating({ getChat: async () => ({ rating: { level: -3 } }) }, { userId: 9 }),
    ).toEqual({ userId: 9, ratingLevel: -3 });
    expect(
      await withStarRating(
        {
          getChat: async () => {
            throw new Error('chat not found');
          },
        },
        { userId: 9 },
      ),
    ).toEqual({ userId: 9 });
    expect(await withStarRating({ getChat: async () => ({}) }, { username: 'n' })).toEqual({
      username: 'n',
    });
  });
});

describe('protected receipts', () => {
  const line =
    'Released.\n\n🧾 Receipt #12 · SHA-256 a1b2c3d4e5f6… · Ed25519 signed · verify: https://app.glayr.xyz/verify/12?sig=abc';
  it('finds the receipt line', () => {
    expect(parseReceiptLine(line)).toEqual({
      id: 12,
      sha: 'a1b2c3d4e5f6',
      verifyUrl: 'https://app.glayr.xyz/verify/12?sig=abc',
    });
    expect(parseReceiptLine('no receipt here')).toBeUndefined();
  });
  it('widget HTML is self-contained and drops the signature query', () => {
    const html = receiptWidgetHtml(parseReceiptLine(line)!);
    expect(html).toContain('GLAYR RECEIPT #12');
    expect(html).not.toMatch(/<script|src=|href=/);
    expect(html).not.toContain('sig=abc');
    expect(new TextEncoder().encode(html).length).toBeLessThan(32768);
  });
});

describe('Glayr Pro (Telegram Stars)', () => {
  it('pre-checkout accepts only our Stars invoice at the current price', async () => {
    const { checkPreCheckout, proPayload } = await import('../src/stars.ts');
    const q = {
      from: { id: 7 },
      currency: 'XTR',
      total_amount: 250,
      invoice_payload: proPayload(7),
    };
    expect(checkPreCheckout(q, 250)).toEqual({ ok: true });
    expect(checkPreCheckout({ ...q, currency: 'USD' }, 250).ok).toBe(false);
    expect(checkPreCheckout({ ...q, invoice_payload: proPayload(8) }, 250).ok).toBe(false);
    expect(checkPreCheckout({ ...q, total_amount: 1 }, 250).ok).toBe(false);
  });
  it('a successful payment records Pro until the subscription expiry', async () => {
    const { recordProPayment, proStatusLine, proPayload } = await import('../src/stars.ts');
    const { openDb } = await import('../src/db.ts');
    const db = openDb(':memory:');
    expect(proStatusLine(db, 7, 0)).toContain('Glayr Free');
    const until = recordProPayment(
      db,
      7,
      {
        currency: 'XTR',
        total_amount: 250,
        invoice_payload: proPayload(7),
        subscription_expiration_date: 1_900_000_000,
        telegram_payment_charge_id: 'c1',
      },
      1_800_000_000_000,
    );
    expect(until).toBe(1_900_000_000_000);
    expect(proStatusLine(db, 7, 1_800_000_000_000)).toContain('Glayr Pro active until');
    expect(
      recordProPayment(
        db,
        7,
        {
          currency: 'XTR',
          total_amount: 250,
          invoice_payload: 'pro:9',
          telegram_payment_charge_id: 'c2',
        },
        0,
      ),
    ).toBeUndefined();
  });
});

describe('voice wake word variants', () => {
  it('accepts common spellings of "Glayr" before a command, not ordinary speech', async () => {
    const { voiceTradeCommand, voiceOrderCommand, voiceShape } = await import('../src/runtime.ts');
    for (const said of ['Glayr, disarm.', 'Clair disarm', 'Glare disarm!', 'Claire, dis arm']) {
      expect(voiceTradeCommand(said)).toBe('disarm');
    }
    expect(voiceTradeCommand('Clare, kill.')).toBe('kill');
    expect(voiceTradeCommand('please disarm the alarm')).toBeUndefined();
    expect(voiceOrderCommand('Glayr. Buy 0.001 at 45,000.')).toEqual({
      side: 'buy',
      sz: '0.001',
      px: '45000',
    });
    expect(voiceShape('hello there')).toEqual({ wake: false, command: false });
    expect(voiceShape('Clair, disarm')).toEqual({ wake: true, command: true });
  });
});

describe('voice: split sentences and protective commands on their own', () => {
  it('"disarm" alone counts; ordinary sentences with the word do not', async () => {
    const { voiceTradeCommand } = await import('../src/runtime.ts');
    expect(voiceTradeCommand('Disarm.')).toBe('disarm');
    expect(voiceTradeCommand('Kill.')).toBe('kill');
    expect(voiceTradeCommand('Glasses, disarm')).toBe('disarm');
    expect(voiceTradeCommand('please disarm the alarm')).toBeUndefined();
  });
  it('after a lone wake word, the next command counts without repeating it', async () => {
    const { voiceTradeCommand, voiceOrderCommand } = await import('../src/runtime.ts');
    expect(voiceOrderCommand('Buy 0.001 at 45,000.')).toBeUndefined();
    expect(voiceOrderCommand('Buy 0.001 at 45,000.', true)).toEqual({
      side: 'buy',
      sz: '0.001',
      px: '45000',
    });
    expect(voiceTradeCommand('disarm now', true)).toBe('disarm');
    expect(voiceTradeCommand('disarm now', false)).toBeUndefined();
  });
});

describe('voice: "this arm" mishearing', () => {
  it('counts only alone or after the wake word', async () => {
    const { voiceTradeCommand } = await import('../src/runtime.ts');
    expect(voiceTradeCommand('This arm.')).toBe('disarm');
    expect(voiceTradeCommand('Glasses, this arm')).toBe('disarm');
    expect(voiceTradeCommand('this arm hurts a lot')).toBeUndefined();
  });
});

describe('voice orders split across transcripts', () => {
  it('joins "Glasses, buy 0.001." with "At 50,000." and accepts "by" after the wake word', async () => {
    const { voiceOrderCommand, startsVoiceOrder } = await import('../src/runtime.ts');
    expect(startsVoiceOrder('Glasses, buy 0.001.')).toBe(true);
    expect(startsVoiceOrder('I want to buy a car')).toBe(false);
    expect(voiceOrderCommand('Glasses, buy 0.001. At 50,000.', true)).toEqual({
      side: 'buy',
      sz: '0.001',
      px: '50000',
    });
    expect(voiceOrderCommand('Glasses, by 0.001 at 50000.')).toEqual({
      side: 'buy',
      sz: '0.001',
      px: '50000',
    });
    expect(voiceOrderCommand('stand by 2 at 5')).toBeUndefined();
  });
});

describe('voice orders from tiny pieces (as Deepgram finalises them)', () => {
  it('reads "50 thousand" and "0 point 001"', async () => {
    const { spokenNumbers, voiceOrderCommand } = await import('../src/runtime.ts');
    expect(spokenNumbers('at 50 thousand')).toBe('at 50000');
    expect(spokenNumbers('buy 0 point 001')).toBe('buy 0.001');
    expect(voiceOrderCommand('Glasses buy 0.001 At 50 thousand.')).toEqual({
      side: 'buy',
      sz: '0.001',
      px: '50000',
    });
  });
});

describe('voice kill mishearings seen live', () => {
  it('"Killed." alone and "Glasses skill." count as kill; sentences do not', async () => {
    const { voiceTradeCommand } = await import('../src/runtime.ts');
    expect(voiceTradeCommand('Killed.')).toBe('kill');
    expect(voiceTradeCommand('Glasses skill.')).toBe('kill');
    expect(voiceTradeCommand('he was killed yesterday')).toBeUndefined();
    expect(voiceTradeCommand('my glasses skill level')).toBeUndefined();
  });
});
