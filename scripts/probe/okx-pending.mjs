// Independent check for demos: ask OKX demo directly how many BTC-USDT orders are open (read-only).
// VERIFIED: python-okx okx/consts.py ORDERS_PENDING = /api/v5/trade/orders-pending; auth per OKX docs-v5.
import { createHmac } from 'node:crypto';
import { loadEnv, registerSecrets, safeFetch } from './lib.mjs';

const env = loadEnv();
registerSecrets(env.OKX_DEMO_API_KEY, env.OKX_DEMO_API_SECRET, env.OKX_DEMO_PASSPHRASE);
const path = '/api/v5/trade/orders-pending?instType=SPOT&instId=BTC-USDT';
const ts = new Date().toISOString();
const sign = createHmac('sha256', env.OKX_DEMO_API_SECRET).update(ts + 'GET' + path).digest('base64');
const r = await safeFetch(
  'https://openapi.okx.com' + path,
  {
    headers: {
      'OK-ACCESS-KEY': env.OKX_DEMO_API_KEY,
      'OK-ACCESS-SIGN': sign,
      'OK-ACCESS-TIMESTAMP': ts,
      'OK-ACCESS-PASSPHRASE': env.OKX_DEMO_PASSPHRASE,
      'x-simulated-trading': '1',
    },
  },
  'okx',
);
const orders = r.body.data ?? [];
console.log(
  `${new Date().toISOString()} OKX demo open BTC-USDT orders: ${orders.length}` +
    (orders.length ? ` (${orders.map((o) => o.ordId).join(', ')})` : ''),
);
