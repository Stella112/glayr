// Live check of Bybit TESTNET reads (read-only): key permissions, balances, open orders, positions.
// Prints counts and permission names only, never key values. Run: node scripts/probe/bybit-testnet.mts
import { readFileSync } from 'node:fs';
import { BybitTestnetAdapter } from '../../packages/adapters/src/bybit.ts';
const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [
      l.slice(0, l.indexOf('=')),
      l
        .slice(l.indexOf('=') + 1)
        .replace(/\s+#.*$/, '')
        .trim(),
    ]),
);
if (!env.BYBIT_TESTNET_API_KEY || !env.BYBIT_TESTNET_API_SECRET)
  throw new Error('Bybit testnet key missing in .env');
const a = new BybitTestnetAdapter({
  apiKey: env.BYBIT_TESTNET_API_KEY,
  secret: env.BYBIT_TESTNET_API_SECRET,
});
console.log('key', await a.keyPermissions());
console.log('checkReady', await a.checkReady());
console.log(
  'balances',
  (await a.balances()).map((b) => `${b.ccy} ${b.eq}`),
);
console.log('open linear orders', (await a.listPending()).length);
console.log('positions', await a.positions());
