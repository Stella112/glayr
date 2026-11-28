/**
 * Glayr Watch feeds (CLAUDE.md P1-2): the two public phishing-domain lists.
 * VERIFIED (2026-11-28, HTTP 200, shapes in fixtures/feeds/):
 *   ScamSniffer  https://raw.githubusercontent.com/scamsniffer/scam-database/main/blacklist/domains.json
 *                → JSON array of hostname strings (363,519; a few carry a ":port").
 *   MetaMask     https://raw.githubusercontent.com/MetaMask/eth-phishing-detect/main/src/config.json
 *                → { version, tolerance, fuzzylist[], whitelist[], blacklist[] } (blacklist 120,589).
 */
import { assertAllowedUrl, DEFAULT_ENDPOINTS } from '@glayr/shared';

export const SCAMSNIFFER_URL = `${DEFAULT_ENDPOINTS.feeds}/scamsniffer/scam-database/main/blacklist/domains.json`;
export const METAMASK_URL = `${DEFAULT_ENDPOINTS.feeds}/MetaMask/eth-phishing-detect/main/src/config.json`;

/** Lowercase hostname without port or trailing dot; undefined when it is not a plausible hostname. */
export function normalizeHost(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const h = raw.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (h.length < 4 || h.length > 253 || !h.includes('.')) return undefined;
  if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(h)) return undefined;
  return h;
}

const hosts = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(normalizeHost).filter((h): h is string => h !== undefined) : [];

export function parseScamSniffer(json: unknown): string[] {
  if (!Array.isArray(json)) throw new Error('ScamSniffer list: expected a JSON array');
  return [...new Set(hosts(json))];
}

export interface MetaMaskLists {
  blacklist: string[];
  whitelist: string[];
  fuzzylist: string[];
}

export function parseMetaMask(json: unknown): MetaMaskLists {
  const o = json as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || !Array.isArray(o.blacklist)) {
    throw new Error('MetaMask config: expected an object with a blacklist array');
  }
  return {
    blacklist: [...new Set(hosts(o.blacklist))],
    whitelist: [...new Set(hosts(o.whitelist))],
    fuzzylist: [...new Set(hosts(o.fuzzylist))],
  };
}

async function getJson(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  assertAllowedUrl(url, 'feeds');
  const r = await fetchImpl(url);
  if (!r.ok) throw new Error(`feed ${url} → HTTP ${r.status}`);
  return r.json();
}

export async function fetchScamSniffer(fetchImpl: typeof fetch = fetch): Promise<string[]> {
  return parseScamSniffer(await getJson(SCAMSNIFFER_URL, fetchImpl));
}

export async function fetchMetaMask(fetchImpl: typeof fetch = fetch): Promise<MetaMaskLists> {
  return parseMetaMask(await getJson(METAMASK_URL, fetchImpl));
}
