import { describe, expect, it } from 'vitest';
import { PaystackError, PaystackTestAdapter } from '../src/paystack.ts';

const SK = 'sk_test_' + 'a'.repeat(40);

function fake(responses: Array<{ status: number; body: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift()!;
    return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response;
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('PaystackTestAdapter', () => {
  it('refuses live keys and empty keys', () => {
    expect(() => new PaystackTestAdapter('sk_live_' + 'a'.repeat(40))).toThrow(/LIVE/);
    expect(() => new PaystackTestAdapter('')).toThrow(/missing/);
  });

  it('initialize sends amount in subunits as a string and maps the documented response', async () => {
    const f = fake([
      {
        status: 200,
        body: {
          status: true,
          message: 'Authorization URL created',
          data: {
            authorization_url: 'https://checkout.paystack.com/x',
            access_code: 'x',
            reference: 'GLAYR-1',
          },
        },
      },
    ]);
    const p = new PaystackTestAdapter(SK, { fetch: f.fn });
    const r = await p.initialize({
      amountMinor: 25_000_000,
      email: 'buyer@example.com',
      reference: 'GLAYR-1',
      currency: 'NGN',
    });
    expect(r).toEqual({
      authorizationUrl: 'https://checkout.paystack.com/x',
      accessCode: 'x',
      reference: 'GLAYR-1',
    });
    expect(f.calls[0]!.url).toBe('https://api.paystack.co/transaction/initialize');
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({
      amount: '25000000',
      email: 'buyer@example.com',
      reference: 'GLAYR-1',
      currency: 'NGN',
    });
    expect((f.calls[0]!.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${SK}`);
  });

  it('verify returns data and rejects odd references before calling', async () => {
    const f = fake([
      {
        status: 200,
        body: { status: true, message: 'Verification successful', data: { status: 'success' } },
      },
    ]);
    const p = new PaystackTestAdapter(SK, { fetch: f.fn });
    expect(await p.verify('GLAYR-1')).toEqual({ status: 'success' });
    expect(f.calls[0]!.url).toBe('https://api.paystack.co/transaction/verify/GLAYR-1');
    await expect(p.verify('../../x')).rejects.toThrow(/invalid reference/);
  });

  it('surfaces API errors', async () => {
    const f = fake([
      { status: 400, body: { status: false, message: 'Transaction reference not found' } },
    ]);
    const p = new PaystackTestAdapter(SK, { fetch: f.fn });
    await expect(p.verify('NOPE')).rejects.toBeInstanceOf(PaystackError);
  });
});
