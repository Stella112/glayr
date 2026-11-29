// Probe (OKX DEMO only): can a protective stop-loss (algo, ordType conditional) be tightened with
// POST /api/v5/trade/amend-algos {instId, algoId, newSlTriggerPx, newSlOrdPx}?
// Path/params from python-okx okx/consts.py (AMEND_ALGO_ORDER) and okx/Trade.py (amend_algo_order: instId, algoId,
// newSlTriggerPx, newSlOrdPx, …). The official docs page could not be fetched past its size cap, so this live call
// is the verification (CLAUDE.md §1.1 c). The stop is far below the market (never triggers) and is cancelled at the end.
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadEnv, registerSecrets, safeFetch } from './lib.mjs';

const env = loadEnv();
registerSecrets(env.OKX_DEMO_API_KEY, env.OKX_DEMO_API_SECRET, env.OKX_DEMO_PASSPHRASE);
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

const stop = await step(
  'place stop-loss sell (algo) at 50% of price',
  'POST',
  '/api/v5/trade/order-algo',
  {
    instId: 'BTC-USDT',
    tdMode: 'cash',
    side: 'sell',
    ordType: 'conditional',
    sz: '0.0001',
    slTriggerPx: (last * 0.5).toFixed(1),
    slOrdPx: '-1',
  },
);
const algoId = stop.data?.[0]?.algoId;
if (!algoId) throw new Error('stop not placed');
const pend = async (label) => {
  const r = await step(
    label,
    'GET',
    '/api/v5/trade/orders-algo-pending?ordType=conditional&instId=BTC-USDT',
  );
  const row = (r.data ?? []).find((x) => x.algoId === algoId);
  console.log(`  slTriggerPx=${row?.slTriggerPx} slOrdPx=${row?.slOrdPx} state=${row?.state}`);
  return row;
};
await pend('pending before');
await step('amend: tighten stop to 60% of price', 'POST', '/api/v5/trade/amend-algos', {
  instId: 'BTC-USDT',
  algoId,
  newSlTriggerPx: (last * 0.6).toFixed(1),
  newSlOrdPx: '-1',
});
await new Promise((r) => setTimeout(r, 1500));
const after = await pend('pending after');
await step('cleanup', 'POST', '/api/v5/trade/cancel-algos', [{ instId: 'BTC-USDT', algoId }]);
writeFileSync(
  new URL('../../fixtures/okx/amend-stop.json', import.meta.url),
  JSON.stringify(
    { probedAt: new Date().toISOString(), last, log, tightened: after?.slTriggerPx },
    null,
    2,
  ),
);
console.log('saved fixtures/okx/amend-stop.json');
