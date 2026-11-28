// Live check of the Binance demo adapter (demo-fapi only): readiness, countdown arm, disarm, snapshot.
import { readFileSync } from 'node:fs';
import { BinanceDemoAdapter } from '../../packages/adapters/src/binance.ts';
const env = Object.fromEntries(
  readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i), l.slice(i + 1).replace(/\s+#.*$/, '').trim()];
  }),
);
const a = new BinanceDemoAdapter({ apiKey: env.BINANCE_DEMO_API_KEY, secret: env.BINANCE_DEMO_API_SECRET });
console.log('checkReady', await a.checkReady());
await a.heartbeat(10);
console.log('heartbeat(10) ok');
await a.disarm();
console.log('disarm ok');
console.log('snapshot', await a.snapshot());
