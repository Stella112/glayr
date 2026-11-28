import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ENDPOINTS,
  SafetyError,
  assertAllowedUrl,
  assertBscTestnetChainId,
  assertNoWithdrawPermission,
  assertOkxDemoHeaders,
  assertPaystackTestKey,
  assertSafeBoot,
  parseHexKey32,
} from '../src/safety.ts';

describe('assertAllowedUrl', () => {
  it.each([
    'https://www.okx.com/api/v5/trade/cancel-all-after',
    'https://openapi.okx.com/api/v5/trade/cancel-all-after',
    'wss://wspap.okx.com/ws/v5/private',
    'https://demo-fapi.binance.com/fapi/v1/countdownCancelAll',
    'https://testnet.binancefuture.com/fapi/v1/time',
    'wss://demo-fstream.binance.com/ws',
    'https://api-testnet.bybit.com/v5/market/time',
    'https://api.paystack.co/transaction',
    'https://api.telegram.org/bot/getMe',
    'wss://api.deepgram.com/v1/listen',
    'https://raw.githubusercontent.com/x/y/main/list.json',
  ])('allows %s', (url) => {
    expect(() => assertAllowedUrl(url)).not.toThrow();
  });

  it.each([
    ['https://fapi.binance.com/fapi/v1/order', /denied/],
    ['https://api.binance.com/api/v3/order', /denied/],
    ['wss://ws.okx.com/ws/v5/private', /denied/],
    ['https://us.okx.com/api/v5/trade/order', /allowlist/],
    ['https://api.bybit.com/v5/order/create', /denied/],
    ['https://bsc-dataseed.bnbchain.org', /denied/],
    ['https://api.hyperliquid.xyz/exchange', /allowlist/],
    ['https://api.coingecko.com/api/v3/ping', /allowlist/],
    ['http://www.okx.com/api/v5/trade/order', /protocol/],
    ['not a url', /invalid URL/],
  ])('refuses %s', (url, msg) => {
    expect(() => assertAllowedUrl(url)).toThrow(SafetyError);
    expect(() => assertAllowedUrl(url)).toThrow(msg);
  });

  it('is case-insensitive on host', () => {
    expect(() => assertAllowedUrl('https://FAPI.BINANCE.COM/x')).toThrow(/denied/);
  });

  it('enforces per-service allowlist', () => {
    expect(() => assertAllowedUrl('https://www.okx.com', 'binance')).toThrow(/binance/);
    expect(() => assertAllowedUrl('https://demo-fapi.binance.com', 'binance')).not.toThrow();
  });

  it('rejects lookalike subdomains of allowed hosts', () => {
    expect(() => assertAllowedUrl('https://www.okx.com.evil.io')).toThrow(/allowlist/);
    expect(() => assertAllowedUrl('https://demo-fapi.binance.com@evil.io')).toThrow(/allowlist/);
  });
});

describe('assertOkxDemoHeaders', () => {
  it('accepts the demo header (any case)', () => {
    expect(() => assertOkxDemoHeaders({ 'x-simulated-trading': '1' })).not.toThrow();
    expect(() => assertOkxDemoHeaders({ 'X-Simulated-Trading': '1' })).not.toThrow();
  });
  it('refuses missing or wrong header', () => {
    expect(() => assertOkxDemoHeaders({})).toThrow(SafetyError);
    expect(() => assertOkxDemoHeaders({ 'x-simulated-trading': '0' })).toThrow(SafetyError);
  });
});

describe('assertPaystackTestKey', () => {
  it('accepts sk_test_ and absent keys', () => {
    expect(() => assertPaystackTestKey('sk_test_abc')).not.toThrow();
    expect(() => assertPaystackTestKey(undefined)).not.toThrow();
    expect(() => assertPaystackTestKey('')).not.toThrow();
  });
  it('refuses sk_live_ and unknown prefixes', () => {
    expect(() => assertPaystackTestKey('sk_live_abc')).toThrow(/LIVE/);
    expect(() => assertPaystackTestKey('pk_test_abc')).toThrow(/sk_test_/);
  });
});

describe('assertBscTestnetChainId', () => {
  it('accepts 97 (number or bigint)', () => {
    expect(() => assertBscTestnetChainId(97)).not.toThrow();
    expect(() => assertBscTestnetChainId(97n)).not.toThrow();
  });
  it.each([56, 1, 0])('refuses chainId %i', (id) => {
    expect(() => assertBscTestnetChainId(id)).toThrow(SafetyError);
  });
});

describe('assertNoWithdrawPermission', () => {
  it('accepts read/trade keys', () => {
    expect(() => assertNoWithdrawPermission(['read_only', 'trade'])).not.toThrow();
    expect(() => assertNoWithdrawPermission([])).not.toThrow();
  });
  it('refuses withdraw or transfer rights', () => {
    expect(() => assertNoWithdrawPermission(['trade', 'withdraw'])).toThrow(/withdraw/);
    expect(() => assertNoWithdrawPermission(['enableInternalTransfer'])).toThrow(/Transfer/);
  });
});

describe('assertSafeBoot', () => {
  it('boots with defaults and an empty env', () => {
    const r = assertSafeBoot({});
    expect(r.endpoints).toEqual(DEFAULT_ENDPOINTS);
    expect(r.bscRpcUrl).toBeUndefined();
  });

  it('boots with a valid testnet config', () => {
    const r = assertSafeBoot({
      PAYSTACK_TEST_SECRET_KEY: 'sk_test_x',
      BSC_TESTNET_RPC_URL: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
    });
    expect(r.bscRpcUrl).toContain('prebsc');
  });

  it('refuses to boot with a live Binance host', () => {
    expect(() =>
      assertSafeBoot({}, { ...DEFAULT_ENDPOINTS, binanceRest: 'https://fapi.binance.com' }),
    ).toThrow(SafetyError);
  });

  it('refuses to boot with an endpoint wired to the wrong service', () => {
    expect(() =>
      assertSafeBoot({}, { ...DEFAULT_ENDPOINTS, okxRest: 'https://demo-fapi.binance.com' }),
    ).toThrow(/okx/);
  });

  it('refuses to boot with a live Paystack key', () => {
    expect(() => assertSafeBoot({ PAYSTACK_TEST_SECRET_KEY: 'sk_live_x' })).toThrow(/LIVE/);
  });

  it('refuses to boot with a mainnet BSC RPC', () => {
    expect(() =>
      assertSafeBoot({ BSC_TESTNET_RPC_URL: 'https://bsc-dataseed.bnbchain.org' }),
    ).toThrow(/denied/);
  });

  it('does not leak the secret key in the error message', () => {
    try {
      assertSafeBoot({ PAYSTACK_TEST_SECRET_KEY: 'sk_live_SUPERSECRET' });
    } catch (e) {
      expect(String(e)).not.toContain('SUPERSECRET');
    }
  });
});

describe('parseHexKey32', () => {
  const good = 'a'.repeat(64);
  it('accepts 32-byte hex and returns 32 bytes', () => {
    expect(parseHexKey32('MASTER_KEY', good)).toHaveLength(32);
    expect(parseHexKey32('MASTER_KEY', good.toUpperCase())).toHaveLength(32);
  });
  it.each([
    ['empty', ''],
    ['missing', undefined],
    ['too short', 'a'.repeat(62)],
    ['too long', 'a'.repeat(66)],
    ['not hex', 'g'.repeat(64)],
    ['0x prefix', `0x${good}`],
    ['all zero', '0'.repeat(64)],
  ])('refuses %s', (_n, v) => {
    expect(() => parseHexKey32('MASTER_KEY', v)).toThrow(SafetyError);
  });
  it('never puts the value in the error', () => {
    const v = 'f'.repeat(63);
    try {
      parseHexKey32('RECEIPT_HMAC_KEY', v);
    } catch (e) {
      expect((e as Error).message).toContain('RECEIPT_HMAC_KEY');
      expect((e as Error).message).not.toContain(v);
    }
  });
});

describe('BSC testnet RPC allowlist', () => {
  it.each([
    'https://bsc-testnet-dataseed.bnbchain.org',
    'https://bsc-testnet.bnbchain.org',
    'https://bsc-prebsc-dataseed.bnbchain.org',
  ])('allows the documented testnet endpoint %s', (u) => {
    expect(() => assertAllowedUrl(u, 'bsc')).not.toThrow();
  });
  it('still refuses mainnet', () => {
    expect(() => assertAllowedUrl('https://bsc-dataseed.bnbchain.org', 'bsc')).toThrow(SafetyError);
  });
});
