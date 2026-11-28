// Read-only probe: OKX demo positions (for the liquidation-distance line) and algo orders (protective stops).
// Saves the raw responses to fixtures/okx/ (no secrets in them) so field names are verified from real data.
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { loadEnv, registerSecrets, safeFetch } from './lib.mjs';

const env = loadEnv();
registerSecrets(env.OKX_DEMO_API_KEY, env.OKX_DEMO_API_SECRET, env.OKX_DEMO_PASSPHRASE);
async function get(path) {
  const ts = new Date().toISOString();
  const sign = createHmac('sha256', env.OKX_DEMO_API_SECRET)
    .update(ts + 'GET' + path)
    .digest('base64');
  return safeFetch(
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
}
const out = {};
for (const p of [
  '/api/v5/account/positions',
  '/api/v5/trade/orders-algo-pending?ordType=conditional',
  '/api/v5/trade/orders-algo-pending?ordType=trigger',
]) {
  const r = await get(p);
  out[p] = { status: r.status, code: r.body.code, msg: r.body.msg, data: r.body.data };
  console.log(
    p,
    '→ HTTP',
    r.status,
    'code',
    r.body.code,
    r.body.msg || '',
    '· rows',
    (r.body.data ?? []).length,
  );
}
writeFileSync(
  new URL('../../fixtures/okx/positions-and-algo.json', import.meta.url),
  JSON.stringify(out, null, 2) + '\n',
);
