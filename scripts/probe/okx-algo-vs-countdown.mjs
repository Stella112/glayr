// Phase-2 probe (OKX DEMO only): does OKX's cancel-all-after countdown also cancel protective stop (algo) orders?
// VERIFIED paths/params: python-okx okx/consts.py (PLACE_ALGO_ORDER /api/v5/trade/order-algo, ORDERS_ALGO_PENDING,
//   CANCEL_ALGOS /api/v5/trade/cancel-algos, ORDERS_PENDING) and okx/Trade.py (place_algo_order: instId, tdMode, side,
//   ordType, sz, slTriggerPx, slOrdPx; cancel_algo_order: [{instId, algoId}]); cancel-all-after {timeOut} from Phase 0.
// Both orders are far from the market so neither can fill. Everything left is cleaned up at the end.
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadEnv, registerSecrets, safeFetch } from './lib.mjs';

const env = loadEnv();
registerSecrets(env.OKX_DEMO_API_KEY, env.OKX_DEMO_API_SECRET, env.OKX_DEMO_PASSPHRASE);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, path, body) {
  const ts = new Date().toISOString();
  const b = body ? JSON.stringify(body) : '';
  const sign = createHmac('sha256', env.OKX_DEMO_API_SECRET)
    .update(ts + method + path + b)
    .digest('base64');
  const r = await safeFetch(
    'https://openapi.okx.com' + path,
    {
      method,
      headers: {
        'OK-ACCESS-KEY': env.OKX_DEMO_API_KEY,
        'OK-ACCESS-SIGN': sign,
        'OK-ACCESS-TIMESTAMP': ts,
        'OK-ACCESS-PASSPHRASE': env.OKX_DEMO_PASSPHRASE,
        'x-simulated-trading': '1',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: b } : {}),
    },
    'okx',
  );
  return r.body;
}
const log = [];
const step = async (label, method, path, body) => {
  const r = await call(method, path, body);
  log.push({ label, path, body: body ?? null, code: r.code, msg: r.msg, data: r.data });
  console.log(`${label}: code ${r.code}${r.msg ? ` ${r.msg}` : ''}`);
  return r;
};

const tick = await call('GET', '/api/v5/market/ticker?instId=BTC-USDT');
const last = Number(tick.data?.[0]?.last);
if (!(last > 0)) throw new Error('no price');
const buyPx = (last * 0.8).toFixed(1);
const sz = (Math.ceil((10 / Number(buyPx)) * 1e8) / 1e8).toFixed(8);

const limit = await step('place regular limit buy (80% of price)', 'POST', '/api/v5/trade/order', {
  instId: 'BTC-USDT',
  tdMode: 'cash',
  side: 'buy',
  ordType: 'limit',
  px: buyPx,
  sz,
});
const stop = await step(
  'place protective stop-loss sell (algo, 50% of price)',
  'POST',
  '/api/v5/trade/order-algo',
  {
    instId: 'BTC-USDT',
    tdMode: 'cash',
    side: 'sell',
    ordType: 'conditional',
    sz: '0.0001',
    slTriggerPx: (last * 0.5).toFixed(1),
    slOrdPx: (last * 0.49).toFixed(1),
  },
);
const algoId = stop.data?.[0]?.algoId;
await step(
  'arm cancel-all-after 10 s (no heartbeat after this)',
  'POST',
  '/api/v5/trade/cancel-all-after',
  { timeOut: '10' },
);
console.log('waiting 20 s for the countdown to fire…');
await wait(20_000);
const regular = await step(
  'regular orders still open',
  'GET',
  '/api/v5/trade/orders-pending?instType=SPOT&instId=BTC-USDT',
);
const algos = await step(
  'stop (algo) orders still open',
  'GET',
  '/api/v5/trade/orders-algo-pending?ordType=conditional',
);
const ourStop = (algos.data ?? []).find((a) => a.algoId === algoId);
const result = {
  limitPlaced: Boolean(limit.data?.[0]?.ordId),
  stopPlaced: Boolean(algoId),
  regularOpenAfterCountdown: (regular.data ?? []).length,
  ourStopStillPending: Boolean(ourStop),
};
console.log('RESULT', JSON.stringify(result));
// Clean up anything left.
for (const o of regular.data ?? [])
  await step('cleanup regular', 'POST', '/api/v5/trade/cancel-order', {
    instId: 'BTC-USDT',
    ordId: o.ordId,
  });
if (ourStop)
  await step('cleanup stop', 'POST', '/api/v5/trade/cancel-algos', [
    { instId: 'BTC-USDT', algoId },
  ]);
writeFileSync(
  new URL('../../fixtures/okx/algo-vs-countdown.json', import.meta.url),
  JSON.stringify({ ranAt: new Date().toISOString(), result, log }, null, 2) + '\n',
);
