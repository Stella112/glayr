/**
 * Glayr startup safety guard (CLAUDE.md §1.3, §6).
 *
 * Testnet / demo / sandbox only. If any configured endpoint or key could touch real money,
 * the process must refuse to boot. Adapters must also call `assertAllowedUrl` before every
 * outbound request (defence in depth).
 *
 * Host list source: CLAUDE.md §6. Each host is re-verified against official docs in Phase 0;
 * status is tracked in docs/UNVERIFIED.md.
 */

export class SafetyError extends Error {
  constructor(message: string) {
    super(`[SAFETY] ${message}`);
    this.name = 'SafetyError';
  }
}

/** Demo / testnet / sandbox hosts that Glayr may call. Nothing else. */
export const ALLOWED_HOSTS = {
  // OKX demo REST shares the production host and is made safe by the x-simulated-trading header
  // (assertOkxDemoHeaders). openapi.okx.com is the documented REST domain since 2026-05-20;
  // www.okx.com is the official python-okx SDK default. Demo WS is wspap.okx.com only.
  okx: ['openapi.okx.com', 'www.okx.com', 'wspap.okx.com'],
  // Binance docs list both testnet REST hosts (General Info vs Trade page header).
  binance: [
    'demo-fapi.binance.com',
    'demo-fstream.binance.com',
    'testnet.binancefuture.com',
    'fstream.binancefuture.com',
  ],
  bybit: ['api-testnet.bybit.com'],
  paystack: ['api.paystack.co'],
  // VERIFIED: docs.bnbchain.org json-rpc-endpoint, "BSC Testnet (ChainID 0x61, 97)"; eth_chainId → 0x61 checked
  bsc: [
    'bsc-testnet-dataseed.bnbchain.org',
    'bsc-testnet.bnbchain.org',
    'bsc-prebsc-dataseed.bnbchain.org',
    'data-seed-prebsc-1-s1.bnbchain.org',
  ],
  telegram: ['api.telegram.org'],
  deepgram: ['api.deepgram.com'],
  feeds: ['raw.githubusercontent.com'],
  // Official Federal Reserve RSS feeds and FOMC calendar page (economic announcements, Watch + Event).
  econ: ['www.federalreserve.gov'],
  // Fortytwo (optional AI reader; reads only, never acts). VERIFIED: docs.fortytwo.network/docs/quickstart.md
  ai: ['api.fortytwo.network'],
  // Supabase project hosts are matched by pattern (SUPABASE_HOST below); this list stays empty.
  supabase: [],
} as const satisfies Record<string, readonly string[]>;

export type ServiceName = keyof typeof ALLOWED_HOSTS;

/** Known live/mainnet hosts that must never be configured, with a reason for the error. */
export const DENIED_HOSTS: Readonly<Record<string, string>> = {
  'fapi.binance.com': 'Binance live futures (use demo-fapi.binance.com)',
  'fstream.binance.com': 'Binance live futures stream',
  'api.binance.com': 'Binance live spot',
  'api.bybit.com': 'Bybit live (use api-testnet.bybit.com)',
  'ws.okx.com': 'OKX live websocket (use wspap.okx.com)',
  'bsc-dataseed.bnbchain.org': 'BSC mainnet RPC',
  'bsc-dataseed.binance.org': 'BSC mainnet RPC',
};

export const BSC_TESTNET_CHAIN_ID = 97;
export const OKX_DEMO_HEADER = 'x-simulated-trading';

/** A Supabase project's API host (project refs are 20 lowercase letters/digits). Records only, no money. */
export const SUPABASE_HOST = /^[a-z0-9]{20}\.supabase\.co$/;

const ALL_ALLOWED: ReadonlySet<string> = new Set(Object.values(ALLOWED_HOSTS).flat());

function parseUrl(raw: string): URL {
  try {
    return new URL(raw);
  } catch {
    throw new SafetyError(`invalid URL: ${JSON.stringify(raw)}`);
  }
}

/**
 * Throws unless `raw` is https/wss and its host is on the allowlist
 * (optionally restricted to one service).
 */
export function assertAllowedUrl(raw: string, service?: ServiceName): URL {
  const url = parseUrl(raw);
  const host = url.hostname.toLowerCase();

  const denied = DENIED_HOSTS[host];
  if (denied) throw new SafetyError(`host ${host} is denied: ${denied}`);

  if (url.protocol !== 'https:' && url.protocol !== 'wss:') {
    throw new SafetyError(`protocol ${url.protocol} not allowed for ${host} (https/wss only)`);
  }

  const allowed: ReadonlySet<string> = service ? new Set(ALLOWED_HOSTS[service]) : ALL_ALLOWED;
  // VERIFIED: supabase.com/docs/guides/api/creating-routes — https://<project_ref>.supabase.co/rest/v1
  if ((service === 'supabase' || !service) && SUPABASE_HOST.test(host)) return url;
  if (!allowed.has(host)) {
    throw new SafetyError(
      `host ${host} is not on the ${service ?? 'global'} demo/testnet allowlist`,
    );
  }
  return url;
}

/** OKX requests must carry the demo-trading header, otherwise they hit live trading. */
export function assertOkxDemoHeaders(headers: Readonly<Record<string, string | undefined>>): void {
  const value = Object.entries(headers).find(([k]) => k.toLowerCase() === OKX_DEMO_HEADER)?.[1];
  if (value !== '1') {
    throw new SafetyError(`OKX request missing "${OKX_DEMO_HEADER}: 1" demo header`);
  }
}

/** Only Paystack test-mode secret keys are accepted. */
export function assertPaystackTestKey(key: string | undefined): void {
  if (!key) return; // absent = feature disabled, not unsafe
  if (key.startsWith('sk_live_')) throw new SafetyError('Paystack LIVE secret key refused');
  if (!key.startsWith('sk_test_')) {
    throw new SafetyError('Paystack secret key must start with sk_test_');
  }
}

/** Call after querying eth_chainId from the configured RPC. */
export function assertBscTestnetChainId(chainId: number | bigint): void {
  if (Number(chainId) !== BSC_TESTNET_CHAIN_ID) {
    throw new SafetyError(`chainId ${String(chainId)} refused; only BSC testnet (97) is allowed`);
  }
}

/**
 * Exchange keys must never carry withdraw/transfer rights.
 * `perms` are the permission labels the exchange reports for the key (exact labels are
 * exchange-specific and verified per adapter); any label mentioning withdraw/transfer is refused.
 */
export function assertNoWithdrawPermission(perms: readonly string[]): void {
  const bad = perms.filter((p) => /withdraw|transfer/i.test(p));
  if (bad.length > 0) {
    throw new SafetyError(`exchange key has forbidden permission(s): ${bad.join(', ')}`);
  }
}

/** Endpoints Glayr is wired to. Constants, not env, so they cannot be silently swapped. */
export const DEFAULT_ENDPOINTS = {
  // VERIFIED: https://www.okx.com/docs-v5/en/#overview-demo-trading-services
  okxRest: 'https://openapi.okx.com',
  okxWs: 'wss://wspap.okx.com',
  binanceRest: 'https://demo-fapi.binance.com',
  binanceWs: 'wss://demo-fstream.binance.com',
  bybitRest: 'https://api-testnet.bybit.com',
  paystackRest: 'https://api.paystack.co',
  telegramApi: 'https://api.telegram.org',
  deepgramWs: 'wss://api.deepgram.com',
  feeds: 'https://raw.githubusercontent.com',
} as const;

export type Endpoints = { -readonly [K in keyof typeof DEFAULT_ENDPOINTS]: string };

const ENDPOINT_SERVICE: Record<keyof Endpoints, ServiceName> = {
  okxRest: 'okx',
  okxWs: 'okx',
  binanceRest: 'binance',
  binanceWs: 'binance',
  bybitRest: 'bybit',
  paystackRest: 'paystack',
  telegramApi: 'telegram',
  deepgramWs: 'deepgram',
  feeds: 'feeds',
};

export interface SafeBootResult {
  endpoints: Endpoints;
  bscRpcUrl: string | undefined;
}

/**
 * Run once at process start (server, bot, probes). Throws SafetyError on any unsafe config;
 * the caller must let it crash the process.
 */
export function assertSafeBoot(
  env: Readonly<Record<string, string | undefined>>,
  endpoints: Endpoints = { ...DEFAULT_ENDPOINTS },
): SafeBootResult {
  for (const [name, url] of Object.entries(endpoints) as [keyof Endpoints, string][]) {
    assertAllowedUrl(url, ENDPOINT_SERVICE[name]);
  }

  assertPaystackTestKey(env.PAYSTACK_TEST_SECRET_KEY);

  const bscRpcUrl = env.BSC_TESTNET_RPC_URL || undefined;
  if (bscRpcUrl) assertAllowedUrl(bscRpcUrl, 'bsc');

  return { endpoints, bscRpcUrl };
}

/**
 * A 32-byte secret given as 64 hex characters (MASTER_KEY for AES-256-GCM, RECEIPT_HMAC_KEY for HMAC-SHA256).
 * Refuses empty, wrong-length, non-hex and all-zero values. The error names the variable, never the value.
 */
export function parseHexKey32(name: string, value: string | undefined): Uint8Array {
  if (!value || !/^[0-9a-fA-F]{64}$/.test(value) || /^0+$/.test(value)) {
    throw new SafetyError(`${name} must be 64 hex characters (32 random bytes)`);
  }
  // Shared with the browser build (glasses app), so no Node Buffer here.
  return Uint8Array.from(value.match(/../g) ?? [], (h) => parseInt(h, 16));
}
