/**
 * Parse a verified Paystack `charge.success` webhook into a credit.
 * VERIFIED: https://paystack.com/docs/payments/webhooks/ ("Transaction Successful" sample, read 2026-11-27):
 *   event, data.reference, data.amount (kobo), data.currency, data.paid_at (ISO), data.customer.first_name/last_name.
 * VERIFIED: https://paystack.com/docs/payments/dedicated-virtual-accounts/ — bank transfers carry
 *   data.authorization.sender_name and data.authorization.narration.
 * Payer name: the bank's sender_name when present (real); otherwise the customer record (MOCK stand-in —
 * CLAUDE.md P0-4 decision 2026-11-27).
 */
import type { StoredCredit } from './db.ts';

export function parseChargeSuccess(raw: Buffer | string): StoredCredit | null {
  let j: unknown;
  try {
    j = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
  } catch {
    return null;
  }
  const ev = j as { event?: unknown; data?: Record<string, unknown> };
  if (ev.event !== 'charge.success' || !ev.data) return null;
  const d = ev.data;
  if (d.status !== undefined && d.status !== 'success') return null;
  const reference = typeof d.reference === 'string' ? d.reference : '';
  const amountMinor = Number(d.amount);
  const currency = typeof d.currency === 'string' ? d.currency : '';
  const paidAt = Date.parse(String(d.paid_at ?? ''));
  if (
    !reference ||
    !Number.isInteger(amountMinor) ||
    amountMinor <= 0 ||
    !currency ||
    !Number.isFinite(paidAt)
  ) {
    return null;
  }
  const auth = (d.authorization ?? {}) as Record<string, unknown>;
  const customer = (d.customer ?? {}) as Record<string, unknown>;
  const bankSender = typeof auth.sender_name === 'string' ? auth.sender_name.trim() : '';
  const customerName = [customer.first_name, customer.last_name]
    .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
    .join(' ')
    .trim();
  const senderName = bankSender || customerName;
  if (!senderName) return null;
  const narration =
    typeof auth.narration === 'string' && auth.narration.trim() ? auth.narration.trim() : undefined;
  return {
    provider: 'paystack',
    reference,
    amountMinor,
    currency,
    senderName,
    senderNameIsMock: !bankSender,
    ...(narration ? { narration } : {}),
    receivedAt: paidAt,
  };
}
