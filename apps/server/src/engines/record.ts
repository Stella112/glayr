/**
 * Glayr Record (CLAUDE.md P2-2): pull the terms of a spoken or written deal out of its text with fixed rules (no
 * AI): amounts with assets, a price, a due time and a payment reference. Both parties then confirm the terms and
 * receive a signed receipt. Only the terms and a SHA-256 hash of the transcript are kept, never the transcript.
 */
import { createHash } from 'node:crypto';

export interface DealTerms {
  amounts: Array<{ value: string; asset: string }>;
  price?: { value: string; per?: string };
  due?: string;
  reference?: string;
}

const ASSETS =
  'USDT|tUSDT|USDC|BTC|ETH|BNB|SOL|NGN|USD|EUR|GBP|naira|dollars?|bitcoin|ether|tether';
const ASSET_NAME: Record<string, string> = {
  naira: 'NGN',
  dollar: 'USD',
  dollars: 'USD',
  bitcoin: 'BTC',
  ether: 'ETH',
  tether: 'USDT',
};
const asset = (a: string) =>
  ASSET_NAME[a.toLowerCase()] ?? a.toUpperCase().replace('TUSDT', 'tUSDT');
const num = (n: string) => n.replace(/,/g, '');

export function extractTerms(text: string): DealTerms {
  const t = text.replace(/\s+/g, ' ');
  const terms: DealTerms = { amounts: [] };

  // "1,580 naira per USDT" / "at 1580 NGN each" / "price 1580"
  const price =
    new RegExp(
      `\\b(?:at|@|price(?: of)?|rate(?: of)?)\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${ASSETS})?(?:\\s*(?:per|each|a|/)\\s*(${ASSETS}))?`,
      'i',
    ).exec(t) ??
    new RegExp(
      `\\b(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${ASSETS})\\s*(?:per|each|/)\\s*(${ASSETS})\\b`,
      'i',
    ).exec(t);
  if (price) {
    terms.price = {
      value: `${num(price[1]!)}${price[2] ? ` ${asset(price[2])}` : ''}`,
      ...(price[3] ? { per: asset(price[3]) } : {}),
    };
  }

  // Amounts: "25 USDT", "250,000 naira" — skip the number already used as the price.
  const amountRe = new RegExp(`\\b(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${ASSETS})\\b`, 'gi');
  for (const m of t.matchAll(amountRe)) {
    if (
      price &&
      m.index !== undefined &&
      price.index !== undefined &&
      m.index >= price.index &&
      m.index < price.index + price[0].length
    ) {
      continue;
    }
    terms.amounts.push({ value: num(m[1]!), asset: asset(m[2]!) });
  }

  const due =
    /\b(?:by|before|due|until)\s+((?:tomorrow|today|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}(?::\d{2})?\s*(?:am|pm)?)(?:\s+(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?)/i.exec(
      t,
    );
  if (due) terms.due = due[1]!.trim();

  const ref = /\b(?:ref(?:erence)?|order(?: id)?|tx(?: id)?)[\s:#-]*([A-Za-z0-9-]{4,40})\b/i.exec(
    t,
  );
  if (ref && /\d/.test(ref[1]!)) terms.reference = ref[1]!;

  return terms;
}

/** One line per fact, for the glasses and Telegram. */
export function termsSummary(t: DealTerms): string[] {
  return [
    ...t.amounts.map((a) => `${Number(a.value).toLocaleString('en-US')} ${a.asset}`),
    ...(t.price ? [`price ${t.price.value}${t.price.per ? ` per ${t.price.per}` : ''}`] : []),
    ...(t.due ? [`due ${t.due}`] : []),
    ...(t.reference ? [`ref ${t.reference}`] : []),
  ];
}

export const hasTerms = (t: DealTerms) => t.amounts.length > 0 || t.price !== undefined;

/** Evidence hash of the agreement text: proves later what was said without keeping it. */
export const transcriptHash = (text: string) =>
  createHash('sha256').update(text.normalize('NFKC').trim(), 'utf8').digest('hex');
