import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  METAMASK_URL,
  SCAMSNIFFER_URL,
  fetchScamSniffer,
  normalizeHost,
  parseMetaMask,
  parseScamSniffer,
} from '../src/feeds.ts';

const fx = (f: string): unknown =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../fixtures/feeds', f), 'utf8'));

describe('normalizeHost', () => {
  it.each([
    ['PrimeValeMarkets.com', 'primevalemarkets.com'],
    ['pqwnsa.top:448', 'pqwnsa.top'],
    ['coinbase_1_login.godaddysites.com', 'coinbase_1_login.godaddysites.com'],
    ['example.com.', 'example.com'],
  ])('%s → %s', (a, b) => expect(normalizeHost(a)).toBe(b));
  it.each([['localhost'], [''], ['http://x.com/a'], ['a b.com'], [42]])('rejects %s', (v) =>
    expect(normalizeHost(v)).toBeUndefined(),
  );
});

describe('ScamSniffer list (real sample)', () => {
  it('parses every real entry, strips the port', () => {
    const d = parseScamSniffer(fx('scamsniffer-domains.sample.json'));
    expect(d).toHaveLength(26);
    expect(d).toContain('primevalemarkets.com');
    expect(d).toContain('pqwnsa.top');
  });
  it('refuses a non-array', () => expect(() => parseScamSniffer({})).toThrow());
});

describe('MetaMask config (real sample)', () => {
  it('reads blacklist, whitelist and fuzzylist', () => {
    const m = parseMetaMask(fx('metamask-config.sample.json'));
    expect(m.blacklist).toHaveLength(26);
    expect(m.blacklist).toContain('coinbase_1_login.godaddysites.com');
    expect(m.whitelist).toContain('metamask.tools');
    expect(m.fuzzylist).toContain('metamask.io');
  });
  it('refuses a config without a blacklist', () =>
    expect(() => parseMetaMask({ version: 2 })).toThrow());
});

describe('fetch', () => {
  it('only calls the allowlisted raw.githubusercontent.com URLs', async () => {
    expect(new URL(SCAMSNIFFER_URL).host).toBe('raw.githubusercontent.com');
    expect(new URL(METAMASK_URL).host).toBe('raw.githubusercontent.com');
    const seen: string[] = [];
    const fake = (async (u: string) => {
      seen.push(u);
      return new Response(JSON.stringify(['a-scam.example.com']), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await fetchScamSniffer(fake)).toEqual(['a-scam.example.com']);
    expect(seen).toEqual([SCAMSNIFFER_URL]);
  });
  it('surfaces HTTP errors', async () => {
    const fake = (async () => new Response('x', { status: 503 })) as unknown as typeof fetch;
    await expect(fetchScamSniffer(fake)).rejects.toThrow(/503/);
  });
});
