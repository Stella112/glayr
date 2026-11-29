// Live check (Binance DEMO futures only): the read-only calls Truth uses. Prints counts and asset names only.
import { readFileSync, writeFileSync } from 'node:fs';
import { BinanceDemoAdapter } from '../../packages/adapters/src/binance.ts';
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
const a = new BinanceDemoAdapter({
  apiKey: env.BINANCE_DEMO_API_KEY,
  secret: env.BINANCE_DEMO_API_SECRET,
});
const balances = await a.balances();
const pending = await a.listPending();
const positions = await a.positions();
console.log(
  'balances',
  balances.filter((b) => Number(b.eq) !== 0).map((b) => `${b.ccy} ${b.eq}`),
);
console.log('open orders', pending.length, 'positions', positions);
writeFileSync(
  'fixtures/binance/truth-reads.json',
  JSON.stringify(
    {
      probedAt: new Date().toISOString(),
      balanceAssets: balances.map((b) => b.ccy),
      openOrders: pending.length,
      positions,
    },
    null,
    2,
  ),
);
