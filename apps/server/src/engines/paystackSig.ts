/**
 * Paystack webhook signature checks (Glayr Release, P0-4). Pure — no I/O.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const HEX_SHA512 = /^[0-9a-f]{128}$/;
const MAX_SKEW_SEC = 300;

function hexEqual(expectedHex: string, givenHex: string): boolean {
  if (!HEX_SHA512.test(givenHex)) return false;
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(givenHex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// VERIFIED: https://paystack.com/docs/payments/webhooks/ (read 2026-11-27)
/** Legacy `x-paystack-signature`: lowercase hex HMAC-SHA512 of the raw body keyed with the secret key. */
export function verifyLegacySignature(
  rawBody: Buffer,
  header: string | undefined,
  secretKey: string,
): boolean {
  try {
    if (
      !Buffer.isBuffer(rawBody) ||
      typeof header !== 'string' ||
      typeof secretKey !== 'string' ||
      !secretKey
    ) {
      return false;
    }
    const expected = createHmac('sha512', secretKey).update(rawBody).digest('hex');
    return hexEqual(expected, header.trim());
  } catch {
    return false;
  }
}

// VERIFIED: https://paystack.com/docs/payments/webhooks/ (read 2026-11-27)
/**
 * `Paystack-Signature: t=<unix seconds>,v1=<keyId>:<hex>[,v1=...]`. HMAC-SHA512 over `${t}.` + raw body,
 * keyed with the whole signing secret (including its `whsec_` prefix). Genuine if any v1 matches and
 * |now - t| <= 300 s.
 */
export function verifyPaystackSignature(
  rawBody: Buffer,
  header: string | undefined,
  signingSecret: string,
  nowSec: number,
): boolean {
  try {
    if (
      !Buffer.isBuffer(rawBody) ||
      typeof header !== 'string' ||
      typeof signingSecret !== 'string' ||
      !signingSecret ||
      !Number.isFinite(nowSec)
    ) {
      return false;
    }

    let t: string | undefined;
    const sigs: string[] = [];
    for (const part of header.split(',')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const key = part.slice(0, eq).trim();
      const value = part.slice(eq + 1).trim();
      if (key === 't') {
        if (t !== undefined) return false; // ambiguous timestamp
        t = value;
      } else if (key === 'v1') {
        const colon = value.indexOf(':');
        if (colon <= 0) continue; // missing key id
        sigs.push(value.slice(colon + 1));
      }
    }
    if (t === undefined || !/^\d{1,12}$/.test(t) || sigs.length === 0) return false;
    if (Math.abs(nowSec - Number(t)) > MAX_SKEW_SEC) return false;

    const expected = createHmac('sha512', signingSecret)
      .update(Buffer.concat([Buffer.from(`${t}.`, 'utf8'), rawBody]))
      .digest('hex');
    let ok = false;
    for (const s of sigs) {
      if (hexEqual(expected, s)) ok = true; // no early exit: check every candidate
    }
    return ok;
  } catch {
    return false;
  }
}
