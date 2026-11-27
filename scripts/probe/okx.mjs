// Phase 0 probe: OKX demo trading. DEMO ONLY — every private call carries x-simulated-trading: 1.
// VERIFIED (auth): https://www.okx.com/docs-v5/en/#overview-rest-authentication — headers
//   OK-ACCESS-KEY/SIGN/TIMESTAMP/PASSPHRASE; sign = Base64(HMAC-SHA256(ts + METHOD + path?query + body));
//   ts ISO 8601 ms. Demo header: #overview-demo-trading-services. REST host openapi.okx.com (docs),
//   www.okx.com (python-okx okx/consts.py API_URL).
// VERIFIED (paths): python-okx okx/consts.py — /api/v5/public/time, /api/v5/public/instruments,
//   /api/v5/market/ticker, /api/v5/trade/order, /api/v5/trade/cancel-order,
//   /api/v5/trade/orders-pending. Docs: /api/v5/account/config (perm), /api/v5/account/balance (ccy).
// UNVERIFIED until this probe: /api/v5/trade/cancel-all-after body {timeOut}, accepted range,
//   and response fields; ticker param name instId. This probe records the real responses.
import { createHmac } from 'node:crypto';
import {
  assertNoWithdrawPermission,
  assertOkxDemoHeaders,
} from '../../packages/shared/src/safety.ts';
import { loadEnv, registerSecrets, safeFetch, saveFixture, show, wait } from './lib.mjs';

const env = loadEnv();
const KEY = env.OKX_DEMO_API_KEY;
const SECRET = env.OKX_DEMO_API_SECRET;
const PASS = env.OKX_DEMO_PASSPHRASE;
if (!KEY || !SECRET || !PASS) throw new Error('OKX demo credentials missing in .env');
registerSecrets(KEY, SECRET, PASS);

const INST = 'BTC-USDT';
const fixtures = {};

async function pickHost() {
  for (const host of ['https://openapi.okx.com', 'https://www.okx.com']) {
    try {
      const r = await safeFetch(`${host}/api/v5/public/time`, undefined, 'okx');
      show(`public/time @ ${host}`, { status: r.status, code: r.body.code });
      if (r.status === 200 && r.body.code === '0') return host;
    } catch (e) {
      console.log(`public/time @ ${host}: ${e.message}`);
    }
  }
  throw new Error('no OKX REST host reachable');
}
const HOST = await pickHost();

async function okx(method, path, body) {
  const ts = new Date().toISOString();
  const bodyStr = body ? JSON.stringify(body) : '';
  const sign = createHmac('sha256', SECRET)
    .update(ts + method + path + bodyStr)
    .digest('base64');
  const headers = {
    'OK-ACCESS-KEY': KEY,
    'OK-ACCESS-SIGN': sign,
    'OK-ACCESS-TIMESTAMP': ts,
    'OK-ACCESS-PASSPHRASE': PASS,
    'Content-Type': 'application/json',
    'x-simulated-trading': '1',
  };
  assertOkxDemoHeaders(headers);
  const r = await safeFetch(
    `${HOST}${path}`,
    { method, headers, body: bodyStr || undefined },
    'okx',
  );
  return r.body;
}

const pendingIds = async () =>
  ((await okx('GET', `/api/v5/trade/orders-pending?instType=SPOT&instId=${INST}`)).data ?? []).map(
    (o) => o.ordId,
  );

// 1. Key permissions — must not include withdraw.
const config = await okx('GET', '/api/v5/account/config');
fixtures.accountConfig = config;
const perm = config.data?.[0]?.perm ?? '';
show('account/config', { code: config.code, msg: config.msg, perm });
if (config.code !== '0') throw new Error(`auth failed: ${config.code} ${config.msg}`);
assertNoWithdrawPermission(perm.split(','));
console.log('withdraw permission: absent ✔');
if (!perm.split(',').includes('trade')) {
  await saveFixture('okx/accountConfig-readonly.json', config);
  console.log('STOP: key has no "trade" permission — create a demo key with Read + Trade.');
  process.exit(2);
}

// 2. Balance, instrument rules, price.
const bal = await okx('GET', '/api/v5/account/balance?ccy=USDT');
fixtures.balance = bal;
show('balance USDT', { code: bal.code, availBal: bal.data?.[0]?.details?.[0]?.availBal });

const inst = await safeFetch(
  `${HOST}/api/v5/public/instruments?instType=SPOT&instId=${INST}`,
  undefined,
  'okx',
);
fixtures.instrument = inst.body;
const { tickSz, lotSz, minSz } = inst.body.data[0];
const tick = await safeFetch(`${HOST}/api/v5/market/ticker?instId=${INST}`, undefined, 'okx');
fixtures.ticker = tick.body;
const last = Number(tick.body.data[0].last);
show('instrument+ticker', { tickSz, lotSz, minSz, last });

const dec = (s) => (s.includes('.') ? s.split('.')[1].length : 0);
const px = (Math.floor((last * 0.8) / Number(tickSz)) * Number(tickSz)).toFixed(dec(tickSz));
const rawSz = Math.max(Number(minSz), 10 / Number(px));
const sz = (Math.ceil(rawSz / Number(lotSz)) * Number(lotSz)).toFixed(dec(lotSz));
show('order plan', { side: 'buy', px, sz, notionalUsdt: (Number(px) * Number(sz)).toFixed(2) });

// 3. Place 2 limit orders well below market (should rest, not fill).
const placed = [];
for (let i = 0; i < 2; i++) {
  const r = await okx('POST', '/api/v5/trade/order', {
    instId: INST,
    tdMode: 'cash',
    side: 'buy',
    ordType: 'limit',
    px,
    sz,
  });
  fixtures[`placeOrder${i + 1}`] = r;
  show(`place ${i + 1}`, {
    code: r.code,
    msg: r.msg,
    ordId: r.data?.[0]?.ordId,
    sCode: r.data?.[0]?.sCode,
    sMsg: r.data?.[0]?.sMsg,
  });
  if (r.data?.[0]?.ordId) placed.push(r.data[0].ordId);
}
if (placed.length < 2) throw new Error('could not place 2 orders; stopping');
show('pending after place', await pendingIds());

// 4. Manual cancel of order 1.
const cancel = await okx('POST', '/api/v5/trade/cancel-order', { instId: INST, ordId: placed[0] });
fixtures.cancelOrder = cancel;
show('cancel-order', {
  code: cancel.code,
  sCode: cancel.data?.[0]?.sCode,
  sMsg: cancel.data?.[0]?.sMsg,
});

// 5. cancel-all-after: probe accepted timeOut values (0 always disables).
fixtures.cancelAllAfter = {};
// Spaced out: back-to-back calls returned 50011 "Too Many Requests" in the first run.
for (const t of ['5', '9', '10', '30', '60', '120', '121', '0']) {
  await wait(3000);
  const r = await okx('POST', '/api/v5/trade/cancel-all-after', { timeOut: t });
  fixtures.cancelAllAfter[`timeOut_${t}`] = r;
  show(`cancel-all-after timeOut=${t}`, { code: r.code, msg: r.msg, data: r.data });
}
await wait(3000);

// 6. Dead-man's switch: arm with the smallest accepted value, stop heartbeating, watch.
const accepted = Object.entries(fixtures.cancelAllAfter)
  .filter(([k, r]) => r.code === '0' && k !== 'timeOut_0')
  .map(([k]) => Number(k.split('_')[1]))
  .sort((a, b) => a - b);
if (!accepted.length) {
  console.log('cancel-all-after accepted no non-zero value — switch NOT available in demo');
} else {
  const t = accepted[0];
  const arm = await okx('POST', '/api/v5/trade/cancel-all-after', { timeOut: String(t) });
  fixtures.armed = arm;
  const armedAt = Date.now();
  show(`ARMED timeOut=${t}s`, { code: arm.code, data: arm.data });
  const timeline = [];
  for (let s = 0; s <= t + 20; s += 5) {
    const ids = await pendingIds();
    const alive = ids.includes(placed[1]);
    timeline.push({
      secondsAfterArm: Math.round((Date.now() - armedAt) / 1000),
      order2Alive: alive,
    });
    console.log(
      `  +${Math.round((Date.now() - armedAt) / 1000)}s order2 ${alive ? 'still open' : 'GONE'}`,
    );
    if (!alive) break;
    await wait(5000);
  }
  fixtures.deadMansSwitchTimeline = timeline;
}

// 7. Cleanup: disarm and cancel anything left.
await okx('POST', '/api/v5/trade/cancel-all-after', { timeOut: '0' });
for (const id of await pendingIds()) {
  if (placed.includes(id))
    await okx('POST', '/api/v5/trade/cancel-order', { instId: INST, ordId: id });
}
show('pending after cleanup', await pendingIds());

fixtures._meta = { host: HOST, instId: INST, probedAt: new Date().toISOString() };
console.log('saved', await saveFixture('okx/probe.json', fixtures));
