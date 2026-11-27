/**
 * Paystack TEST-mode adapter (sk_test_ only; the safety guard refuses sk_live_).
 * VERIFIED (read in browser 2026-11-27): https://paystack.com/docs/api/transaction/
 *   POST /transaction/initialize {amount (subunit, string), email, currency?, reference?, metadata?}
 *     → data { authorization_url, access_code, reference }
 *   GET /transaction/verify/:reference → data { status, reference, amount, currency, paid_at, customer, authorization… }
 *   Headers: Authorization: Bearer <secret>, Content-Type: application/json.
 * Glayr never sees card details: the payer uses Paystack's own checkout page.
 */
import { assertAllowedUrl, assertPaystackTestKey, DEFAULT_ENDPOINTS } from '@glayr/shared';

export interface PaystackInit {
  authorizationUrl: string;
  accessCode: string;
  reference: string;
}

export class PaystackError extends Error {
  readonly status: number;
  constructor(status: number, msg: string) {
    super(`Paystack ${status}: ${msg}`);
    this.name = 'PaystackError';
    this.status = status;
  }
}

export class PaystackTestAdapter {
  private readonly key: string;
  private readonly host: string;
  private readonly fetchImpl: typeof fetch;

  constructor(secretKey: string, opts: { fetch?: typeof fetch; host?: string } = {}) {
    assertPaystackTestKey(secretKey);
    if (!secretKey) throw new Error('Paystack test secret key missing');
    this.key = secretKey;
    this.host = opts.host ?? DEFAULT_ENDPOINTS.paystackRest;
    this.fetchImpl = opts.fetch ?? fetch;
    assertAllowedUrl(this.host, 'paystack');
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const url = `${this.host}${path}`;
    assertAllowedUrl(url, 'paystack');
    const res = await this.fetchImpl(url, {
      method,
      headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await res.json()) as { status?: boolean; message?: string; data?: T };
    if (!res.ok || json.status !== true || json.data === undefined) {
      throw new PaystackError(res.status, json.message ?? 'request failed');
    }
    return json.data;
  }

  async initialize(o: {
    amountMinor: number;
    email: string;
    reference: string;
    currency?: string;
  }): Promise<PaystackInit> {
    const d = await this.call<{
      authorization_url: string;
      access_code: string;
      reference: string;
    }>('POST', '/transaction/initialize', {
      amount: String(o.amountMinor),
      email: o.email,
      reference: o.reference,
      ...(o.currency ? { currency: o.currency } : {}),
    });
    return {
      authorizationUrl: d.authorization_url,
      accessCode: d.access_code,
      reference: d.reference,
    };
  }

  /** Returns the transaction `data` object (same shape as the charge.success webhook's `data`). */
  async verify(reference: string): Promise<Record<string, unknown>> {
    if (!/^[A-Za-z0-9.=-]{1,100}$/.test(reference)) throw new Error('invalid reference');
    return this.call<Record<string, unknown>>(
      'GET',
      `/transaction/verify/${encodeURIComponent(reference)}`,
    );
  }
}
