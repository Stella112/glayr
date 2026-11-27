// Phase 0 probe: Binance USDⓈ-M futures DEMO. Never touches fapi.binance.com (safety guard denies it).
// VERIFIED: https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info —
//   testnet REST https://demo-fapi.binance.com; SIGNED = hex HMAC-SHA256(secret, query+body) in `signature`,
//   header X-MBX-APIKEY, timestamp ms, recvWindow. GET /fapi/v1/time (serverTime).
// VERIFIED: .../trade/rest-api/Auto-Cancel-All-Open-Orders — POST /fapi/v1/countdownCancelAll
//   {symbol, countdownTime ms; 0 disables}. New Order POST /fapi/v1/order (LIMIT: timeInForce, quantity, price).
//   New Algo Order POST /fapi/v1/algoOrder {algoType=CONDITIONAL, symbol, side, type, triggerPrice, quantity};
//   GET/DELETE /fapi/v1/algoOrder {algoId}; DELETE /fapi/v1/algoOpenOrders {symbol};
//   DELETE /fapi/v1/allOpenOrders {symbol}. Error -4120 = conditional type must use algo endpoint.
// VERIFIED: .../common-definition — filters PRICE_FILTER.tickSize, LOT_SIZE.stepSize, MIN_NOTIONAL.notional,
//   PERCENT_PRICE.multiplierDown. GET /fapi/v1/exchangeInfo.
// UNVERIFIED until this probe: GET /fapi/v1/openOrders params/fields, GET /fapi/v2/ticker/price fields,
//   minimum countdownTime, and whether the countdown cancels algo orders. Recorded below.
import { createHmac } from 'node:crypto';
import { loadEnv, registerSecrets, safeFetch, saveFixture, show, wait } from './lib.mjs';

const env = loadEnv();
const KEY = env.BINANCE_DEMO_API_KEY;
const SECRET = env.BINANCE_DEMO_API_SECRET;
if (!KEY || !SECRET) throw new Error('Binance demo credentials missing in .env');
registerSecrets(KEY, SECRET);

const SYMBOL = 'BTCUSDT';
const fixtures = {};

async function pickHost() {
  for (const host of ['https://demo-fapi.binance.com', 'https://testnet.binancefuture.com']) {
    try {
      const r = await safeFetch(`${host}/fapi/v1/time`, undefined, 'binance');
      show(`time @ ${host}`, { status: r.status, hasServerTime: 'serverTime' in r.body });
      if (r.status === 200 && 'serverTime' in r.body) return host;
    } catch (e) {
      console.log(`time @ ${host}: ${e.message}`);
    }
  }
  throw new Error('no Binance demo host reachable');
}
const HOST = await pickHost();

async function signed(method, path, params = {}) {
  const qs = new URLSearchParams({ ...params, recvWindow: '5000', timestamp: String(Date.now()) });
  qs.append('signature', createHmac('sha256', SECRET).update(qs.toString()).digest('hex'));
  const r = await safeFetch(
    `${HOST}${path}?${qs}`,
    { method, headers: { 'X-MBX-APIKEY': KEY } },
    'binance',
  );
  return r.body;
}

// 1. Market rules and price.
const info = await safeFetch(`${HOST}/fapi/v1/exchangeInfo`, undefined, 'binance');
const sym = info.body.symbols.find((s) => s.symbol === SYMBOL);
const f = Object.fromEntries(sym.filters.map((x) => [x.filterType, x]));
fixtures.symbolInfo = { symbol: sym.symbol, status: sym.status, filters: sym.filters };
const ticker = await safeFetch(
  `${HOST}/fapi/v2/ticker/price?symbol=${SYMBOL}`,
  undefined,
  'binance',
);
fixtures.tickerV2 = ticker.body;
const last = Number(ticker.body.price);
const tick = Number(f.PRICE_FILTER.tickSize);
const step = Number(f.LOT_SIZE.stepSize);
const minNotional = Number(f.MIN_NOTIONAL?.notional ?? 5);
const multDown = Number(f.PERCENT_PRICE?.multiplierDown ?? 0.5);
show('rules', { last, tick, step, minNotional, multDown, filterTypes: Object.keys(f) });

const dec = (n) =>
  String(n).includes('.') ? String(n).split('.')[1].replace(/0+$/, '').length : 0;
const roundTo = (x, s, fn) => (fn(x / s) * s).toFixed(dec(s));
// Resting buy below market but above the PERCENT_PRICE floor (price >= mark * multiplierDown).
const px = roundTo(last * Math.min(multDown + 0.02, 0.98), tick, Math.ceil);
const qty = roundTo((minNotional * 1.5) / Number(px), step, Math.ceil);
const trigger = roundTo(last * 1.2, tick, Math.ceil); // stop far above market, never triggers
show('plan', { px, qty, trigger, notional: (Number(px) * Number(qty)).toFixed(2) });

// 2. Two resting LIMIT orders + one conditional stop.
const orderIds = [];
for (let i = 1; i <= 2; i++) {
  const r = await signed('POST', '/fapi/v1/order', {
    symbol: SYMBOL,
    side: 'BUY',
    type: 'LIMIT',
    timeInForce: 'GTC',
    quantity: qty,
    price: px,
  });
  fixtures[`newOrder${i}`] = r;
  show(`LIMIT ${i}`, { orderId: r.orderId, status: r.status, code: r.code, msg: r.msg });
  if (r.orderId) orderIds.push(r.orderId);
}
const stopViaOrder = await signed('POST', '/fapi/v1/order', {
  symbol: SYMBOL,
  side: 'BUY',
  type: 'STOP_MARKET',
  stopPrice: trigger,
  quantity: qty,
});
fixtures.stopViaOrderEndpoint = stopViaOrder;
show('STOP_MARKET via /fapi/v1/order', {
  code: stopViaOrder.code,
  msg: stopViaOrder.msg,
  orderId: stopViaOrder.orderId,
});

const algo = await signed('POST', '/fapi/v1/algoOrder', {
  algoType: 'CONDITIONAL',
  symbol: SYMBOL,
  side: 'BUY',
  type: 'STOP_MARKET',
  triggerPrice: trigger,
  quantity: qty,
});
fixtures.newAlgoOrder = algo;
show('STOP_MARKET via /fapi/v1/algoOrder', {
  algoId: algo.algoId,
  algoStatus: algo.algoStatus,
  code: algo.code,
  msg: algo.msg,
});

const openOrders = async () => {
  const r = await signed('GET', '/fapi/v1/openOrders', { symbol: SYMBOL });
  return Array.isArray(r) ? r : ((fixtures.openOrdersError = r), []);
};
const algoStatus = async () =>
  algo.algoId
    ? (await signed('GET', '/fapi/v1/algoOrder', { algoId: String(algo.algoId) })).algoStatus
    : null;

const before = await openOrders();
fixtures.openOrdersBefore = before;
show('open before', {
  ids: before.map((o) => `${o.orderId}:${o.type}`),
  algoStatus: await algoStatus(),
});

// 3. countdownCancelAll: which values are accepted?
fixtures.countdown = {};
for (const ms of ['1000', '5000', '10000', '0']) {
  const r = await signed('POST', '/fapi/v1/countdownCancelAll', {
    symbol: SYMBOL,
    countdownTime: ms,
  });
  fixtures.countdown[`ms_${ms}`] = r;
  show(`countdown ${ms}ms`, r);
}

// 4. Arm 10 s, stop heartbeating, watch what disappears.
if (orderIds.length || algo.algoId) {
  const arm = await signed('POST', '/fapi/v1/countdownCancelAll', {
    symbol: SYMBOL,
    countdownTime: '10000',
  });
  fixtures.armed = arm;
  const t0 = Date.now();
  show('ARMED 10000ms', arm);
  const timeline = [];
  for (let i = 0; i < 8; i++) {
    await wait(5000);
    const open = await openOrders();
    const row = {
      secondsAfterArm: Math.round((Date.now() - t0) / 1000),
      limitsOpen: orderIds.filter((id) => open.some((o) => o.orderId === id)).length,
      algoStatus: await algoStatus(),
    };
    timeline.push(row);
    console.log(
      `  +${row.secondsAfterArm}s limits open: ${row.limitsOpen}/${orderIds.length}, algo: ${row.algoStatus}`,
    );
    if (row.limitsOpen === 0 && row.algoStatus !== 'NEW' && i >= 3) break;
  }
  fixtures.deadMansSwitchTimeline = timeline;
}

// 5. Cleanup.
await signed('POST', '/fapi/v1/countdownCancelAll', { symbol: SYMBOL, countdownTime: '0' });
fixtures.cleanupAll = await signed('DELETE', '/fapi/v1/allOpenOrders', { symbol: SYMBOL });
fixtures.cleanupAlgo = await signed('DELETE', '/fapi/v1/algoOpenOrders', { symbol: SYMBOL });
show('after cleanup', { open: (await openOrders()).length, algoStatus: await algoStatus() });

fixtures._meta = { host: HOST, symbol: SYMBOL, probedAt: new Date().toISOString() };
console.log('saved', await saveFixture('binance/probe.json', fixtures));
