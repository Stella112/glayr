/**
 * Glayr server entry point. Run: pnpm --filter @glayr/server dev  (loads ../../.env).
 * The safety guard runs before anything else and the process refuses to start on any unsafe config.
 */
import { createPrivateKey } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertNoWithdrawPermission,
  assertSafeBoot,
  parseDotEnv,
  parseHexKey32,
} from '@glayr/shared';
import {
  OkxDemoAdapter,
  BinanceDemoAdapter,
  FortytwoReader,
  BybitTestnetAdapter,
  PaystackTestAdapter,
  BscTestnetReader,
  fetchFedFeed,
  fetchFomcMeetings,
  fomcStatementTime,
  type FomcMeeting,
  DeepgramStream,
  fetchMetaMask,
  fetchScamSniffer,
} from '@glayr/adapters';
import {
  formatTokenAmount,
  isAddress,
  parseTokenAmount,
  type SeenTransfer,
} from './engines/meet.ts';
import {
  guardStats,
  ingestLists,
  lastWatchRun,
  sqliteDomainSet,
  ingestAnnouncements,
  watchPostText,
} from './engines/watch.ts';
import type { WebSocket } from 'ws';
import { buildApp, makeGlassesSender } from './app.ts';
import { createBot } from './bot.ts';
import { openDb } from './db.ts';
import { TradeEngine } from './engines/trade.ts';
import { SupabaseReplicator } from './replicate.ts';
import { MockWalletHistoryAdapter } from './engines/truth.ts';
import { ReceiptStore } from './receipts.ts';
import { latestStoredOkxKey } from './storedKeys.ts';
import { validPolicy, validPrefs, type TradingPolicy, type UserPrefs } from './miniappApi.ts';
import { loadOfficials } from './officials.ts';
import { affectedAssets, detectCampaigns } from './engines/watchCampaigns.ts';
import { businessReplySender } from './businessBot.ts';
import { GlayrRuntime, type Notifier } from './runtime.ts';

// Read .env with the shared parser (Node's --env-file truncates values containing '#').
// Variables already set in the process environment win over the file.
const envPath = resolve(import.meta.dirname, '../../../.env');
const env: Record<string, string | undefined> = {
  ...(existsSync(envPath) ? parseDotEnv(readFileSync(envPath, 'utf8')) : {}),
  ...process.env,
};
assertSafeBoot(env);
// Both 32-byte keys are required: no unsigned receipts, no unencrypted exchange keys.
const receiptKey = Buffer.from(parseHexKey32('RECEIPT_HMAC_KEY', env.RECEIPT_HMAC_KEY));
const masterKey = parseHexKey32('MASTER_KEY', env.MASTER_KEY);
// Ed25519 receipt signing key (base64 PKCS#8 DER). The server refuses to boot without a valid one.
const receiptSigningKey = (() => {
  try {
    const k = createPrivateKey({
      key: Buffer.from(env.RECEIPT_ED25519_PRIVATE_KEY ?? '', 'base64'),
      format: 'der',
      type: 'pkcs8',
    });
    if (k.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519');
    return k;
  } catch {
    throw new Error('RECEIPT_ED25519_PRIVATE_KEY must be a base64 PKCS#8 DER Ed25519 private key');
  }
})();

const need = (k: string): string => {
  const v = env[k];
  if (!v) throw new Error(`${k} missing in .env`);
  return v;
};
const num = (k: string, d: number): number => {
  const v = Number(env[k]);
  return Number.isFinite(v) && v > 0 ? v : d;
};

const dev = env.NODE_ENV === 'development';
const port = num('SERVER_PORT', 8787);
const db = openDb(env.GLAYR_DB ?? 'glayr.sqlite');

// Prefer the key added in the Mini App (P1-1, sealed with MASTER_KEY); otherwise the .env demo key.
const storedOkx = latestStoredOkxKey(db, masterKey);
const envOkx = {
  apiKey: need('OKX_DEMO_API_KEY'),
  secret: need('OKX_DEMO_API_SECRET'),
  passphrase: need('OKX_DEMO_PASSPHRASE'),
};
const okx = new OkxDemoAdapter(storedOkx ?? envOkx);
console.log(
  `[glayr] OKX demo key: ${storedOkx ? 'from the Mini App (encrypted store)' : 'from .env'}`,
);

// Trade exchange: OKX demo (primary) or Binance demo futures (secondary), chosen with TRADE_EXCHANGE.
// Truth and Watch keep reading OKX. Binance's verified countdown range is 1-10 s, so it heartbeats faster.
const useBinance = env.TRADE_EXCHANGE === 'binance';
if (env.TRADE_EXCHANGE && !['okx', 'binance'].includes(env.TRADE_EXCHANGE))
  throw new Error('TRADE_EXCHANGE must be okx or binance');
const tradeEx = useBinance
  ? new BinanceDemoAdapter({
      apiKey: need('BINANCE_DEMO_API_KEY'),
      secret: need('BINANCE_DEMO_API_SECRET'),
    })
  : okx;
console.log(`[glayr] Trade exchange: ${tradeEx.label}`);
const trade = new TradeEngine(tradeEx, {
  heartbeatIntervalS: useBinance
    ? num('BINANCE_HEARTBEAT_INTERVAL_S', 4)
    : num('TRADE_HEARTBEAT_INTERVAL_S', 30),
  windowS: useBinance ? num('BINANCE_WINDOW_S', 10) : num('TRADE_WINDOW_S', 60),
  presenceTimeoutS: num('PRESENCE_TIMEOUT_S', 15),
  explicitRearm: true,
  maxSessionS: num('TRADE_MAX_SESSION_MIN', 120) * 60,
  // "Tighten stops" on take-off (OKX; % from the price). 0 turns it off.
  ...(num('TRADE_TIGHTEN_STOPS_PCT', 2) > 0
    ? { tightenStopsPct: num('TRADE_TIGHTEN_STOPS_PCT', 2) }
    : {}),
  ...(env.TRADE_MAX_OPEN_ORDERS ? { maxOpenOrders: num('TRADE_MAX_OPEN_ORDERS', 10) } : {}),
});

const sockets = new Map<string, WebSocket>();
// Bound once the bot exists (the runtime is created first).
let sendBusinessReplyLate: (
  connectionId: string,
  chatId: number,
  text: string,
) => Promise<void> = async () => {
  throw new Error('bot not ready');
};
// Guard's official-account allowlist (permanent Telegram ids). Starts empty; the owner adds with /official.
const officialIds = new Map<number, string>();
loadOfficials(db, officialIds);
const receipts = new ReceiptStore(db, receiptKey, receiptSigningKey);
const publicBaseUrl = env.PUBLIC_SERVER_URL || `http://127.0.0.1:${port}`;
// The bot needs the runtime and the runtime needs the bot's notifier: bind lazily.
let notifier: Notifier = { send: async () => undefined };
const runtime = new GlayrRuntime({
  db,
  now: Date.now,
  notifier: { send: (to, text) => notifier.send(to, text) },
  sendToGlasses: makeGlassesSender(sockets),
  trade,
  truthSource: okx,
  // Claims made in an exchange's name are checked against that exchange's test account when connected
  // (read-only calls): Bybit testnet, Binance demo futures. Everything else: OKX demo.
  truthByBrand: {
    ...(env.BYBIT_TESTNET_API_KEY && env.BYBIT_TESTNET_API_SECRET
      ? {
          Bybit: new BybitTestnetAdapter({
            apiKey: env.BYBIT_TESTNET_API_KEY,
            secret: env.BYBIT_TESTNET_API_SECRET,
          }),
        }
      : {}),
    ...(env.BINANCE_DEMO_API_KEY && env.BINANCE_DEMO_API_SECRET
      ? {
          Binance: new BinanceDemoAdapter({
            apiKey: env.BINANCE_DEMO_API_KEY,
            secret: env.BINANCE_DEMO_API_SECRET,
          }),
        }
      : {}),
  },
  placeOrder: (side, px, sz) => tradeEx.placeLimit(side, px, sz),
  lastPrice: () => tradeEx.lastPrice(),
  sendBusinessReply: (connectionId, chatId, text) =>
    sendBusinessReplyLate(connectionId, chatId, text),
  bigOrderUsd: num('BIG_ORDER_USD', 500),
  wallet: new MockWalletHistoryAdapter(),
  ...(env.PAYSTACK_TEST_SECRET_KEY
    ? { payments: new PaystackTestAdapter(env.PAYSTACK_TEST_SECRET_KEY) }
    : {}),
  ...(env.GLAYR_DEMO_PAYER_EMAIL ? { demoPayerEmail: env.GLAYR_DEMO_PAYER_EMAIL } : {}),
  // Links are checked against the Watch tables (P1-2); the official allowlist starts empty (CLAUDE.md §1.1).
  guardCtx: {
    blocklistDomains: sqliteDomainSet(db),
    verifiedOfficialUsernames: new Set(),
    verifiedOfficialIds: officialIds,
  },
  receipts,
  publicBaseUrl,
  // P1-4 voice: Deepgram Nova-3 when a key is set; without it the glasses mic stays off.
  ...(env.DEEPGRAM_API_KEY
    ? {
        stt: (onFinal: (text: string) => void) =>
          new DeepgramStream({
            apiKey: env.DEEPGRAM_API_KEY!,
            onFinal,
            onError: (m) => console.error('[glayr] speech-to-text:', m),
          }),
      }
    : {}),
  // TEMPORARY test aid (off unless VOICE_DEBUG=1): last transcripts in the private dev panel, memory only.
  voiceDebug: env.VOICE_DEBUG === '1',
  // Optional AI reader (Fortytwo): suggestions only; rules and exchange data decide.
  ...(env.FORTYTWO_API_KEY
    ? {
        ai: new FortytwoReader({
          apiKey: env.FORTYTWO_API_KEY,
          ...(env.FORTYTWO_MODEL ? { model: env.FORTYTWO_MODEL } : {}),
        }),
      }
    : {}),
});
console.log(
  `[glayr] AI reader: ${env.FORTYTWO_API_KEY ? 'Fortytwo (suggestions only)' : 'off (no FORTYTWO_API_KEY)'}`,
);
console.log(
  `[glayr] Bybit testnet reads: ${env.BYBIT_TESTNET_API_KEY ? 'on (Truth for claims made in Bybit’s name)' : 'off (no BYBIT_TESTNET_API_KEY)'}`,
);

// Trading safety policy from the Mini App, kept in a settings table and applied live.
db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
const defaultPolicy: TradingPolicy = {
  maxSessionMin: num('TRADE_MAX_SESSION_MIN', 120),
  maxOpenOrders: num('TRADE_MAX_OPEN_ORDERS', 10),
  bigOrderUsd: num('BIG_ORDER_USD', 500),
  eventAutoPause: env.EVENT_AUTO_PAUSE !== 'false',
};
function readPolicy(): TradingPolicy {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'trading_policy'").get() as
    { value: string } | undefined;
  const saved = row ? validPolicy(JSON.parse(row.value) as Record<string, unknown>) : undefined;
  return saved && typeof saved !== 'string' ? saved : defaultPolicy;
}
function applyPolicy(p: TradingPolicy): void {
  trade.updateLimits({ maxSessionS: p.maxSessionMin * 60, maxOpenOrders: p.maxOpenOrders });
  runtime.setBigOrderUsd(p.bigOrderUsd);
  runtime.setEventAutoPause(p.eventAutoPause);
}
applyPolicy(readPolicy());

// Mini App preferences (payment verification, confirmations, voice, chat screening), stored and applied live.
const defaultPrefs: UserPrefs = {
  nameThreshold: Number(env.NAME_MATCH_THRESHOLD) || 0.85,
  payWindowMin: 15,
  holdSeconds: 1.5,
  voiceSos: true,
  screeningPaused: false,
};
function readPrefs(): UserPrefs {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'prefs'").get() as
    { value: string } | undefined;
  const saved = row ? validPrefs(JSON.parse(row.value) as Record<string, unknown>) : undefined;
  return saved && typeof saved !== 'string' ? saved : defaultPrefs;
}
function applyPrefs(p: UserPrefs): void {
  runtime.setPrefs({
    nameThreshold: p.nameThreshold,
    payWindowS: p.payWindowMin * 60,
    holdMs: Math.round(p.holdSeconds * 1000),
    voiceSos: p.voiceSos,
    screeningPaused: p.screeningPaused,
  });
}
applyPrefs(readPrefs());

const { bot, notifier: botNotifier } = createBot(
  need('TELEGRAM_BOT_TOKEN'),
  runtime,
  db,
  env.GLAYR_MINIAPP_URL || undefined,
  officialIds,
  (amount, from, opts) => startMeetNow(amount, from, opts),
);
notifier = botNotifier;
sendBusinessReplyLate = businessReplySender(bot, db);

/** Demo helper: two resting buy limits ~20 % below market, ~10 USDT each (same plan as the Phase 0 probe). */
async function placeDemoOrders(): Promise<string> {
  const price = await okx.lastPrice();
  if (!price) return 'No price from OKX.';
  const px = (Math.floor(price * 0.8 * 10) / 10).toFixed(1);
  const sz = (Math.ceil((10 / Number(px)) * 1e8) / 1e8).toFixed(8);
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) ids.push(await okx.placeLimit('buy', px, sz));
  return `Placed ${ids.length} OKX demo buy orders at ${px} (size ${sz}).`;
}

const app = await buildApp({
  runtime,
  sockets,
  ...(env.PAYSTACK_TEST_SECRET_KEY ? { paystackSecretKey: env.PAYSTACK_TEST_SECRET_KEY } : {}),
  ...(env.PAYSTACK_WEBHOOK_SECRET ? { paystackSigningSecret: env.PAYSTACK_WEBHOOK_SECRET } : {}),
  dev,
  devActions: { placeDemoOrders, runWatch: () => runWatch() },
  receipts,
  miniAppDir: resolve(import.meta.dirname, '../../miniapp/dist'),
  miniApp: {
    db,
    botToken: need('TELEGRAM_BOT_TOKEN'),
    masterKey,
    now: Date.now,
    pair: (tg, code) => runtime.pair(tg, code),
    onCodeWordSet: () => runtime.refreshMic(),
    isOwner: (tg) => runtime.isOwner(tg),
    onOkxKeyChanged: (c) => okx.setCredentials(c ?? envOkx),
    policy: {
      get: readPolicy,
      set: (p) => {
        db.prepare(
          "INSERT INTO settings (key, value) VALUES ('trading_policy', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        ).run(JSON.stringify(p));
        applyPolicy(p);
      },
    },
    unpair: (tg) => runtime.unpair(tg),
    prefs: {
      get: readPrefs,
      set: (p) => {
        db.prepare(
          "INSERT INTO settings (key, value) VALUES ('prefs', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        ).run(JSON.stringify(p));
        applyPrefs(p);
      },
    },
    receipts,
    publicBaseUrl,
    // Ask OKX demo what the submitted key may do; refuse withdraw, require at least read access.
    checkOkxKey: async (c) => {
      try {
        const perms = await new OkxDemoAdapter(c).keyPermissions();
        assertNoWithdrawPermission(perms);
        if (!perms.includes('read_only') && !perms.includes('trade')) {
          return { ok: false, reason: 'This key has no read or trade permission.' };
        }
        return { ok: true, perms };
      } catch (e) {
        return { ok: false, reason: `OKX demo refused the key: ${(e as Error).message}` };
      }
    },
  },
});

await app.listen({ host: '127.0.0.1', port });
console.log(`[glayr] server on http://127.0.0.1:${port}${dev ? `  (dev panel: /dev)` : ''}`);

const ticker = setInterval(() => {
  runtime.tick().catch((e: unknown) => console.error('[glayr] tick failed:', (e as Error).message));
}, 1000);

// Glayr Watch (P1-2): refresh both public lists daily; post news to the Watch channel when they grow.
const watchChannel = env.TELEGRAM_WATCH_CHANNEL_ID || undefined;
let watchRunning = false;
async function runWatch(): Promise<string> {
  if (watchRunning) return 'Watch already running.';
  watchRunning = true;
  try {
    const [scamsniffer, metamask] = await Promise.all([fetchScamSniffer(), fetchMetaMask()]);
    const r = ingestLists(db, { scamsniffer, metamask }, Date.now());
    const post = watchPostText(r, guardStats(db, Date.now()));
    const shown = runtime.watchUpdate(r, post);
    if (shown && watchChannel) await bot.api.sendMessage(watchChannel, post);
    const msg = `Watch: ${r.total} sites, ${r.added} new${r.baseline ? ' (baseline)' : ''}${shown && watchChannel ? ', posted to channel' : ''}.`;
    console.log(`[glayr] ${msg}`);
    return msg;
  } catch (e) {
    console.error('[glayr] watch failed:', (e as Error).message);
    return `Watch failed: ${(e as Error).message}`;
  } finally {
    watchRunning = false;
  }
}
const DAY_MS = 24 * 3600_000;
const lastRun = lastWatchRun(db);
if (!lastRun || Date.now() - lastRun.ts > DAY_MS - 3600_000) void runWatch();
const watchTimer = setInterval(() => void runWatch(), DAY_MS);

// Watch: official OKX announcements and maintenance (public API), every 30 min; first run is a baseline.
let maintenanceSeen = new Set<string>();
async function runAnnouncements(): Promise<string> {
  try {
    const now = Date.now();
    const { baseline, fresh } = ingestAnnouncements(db, 'okx', await okx.announcements(), now);
    const maintenance = (await okx.systemStatus()).filter((m) => !maintenanceSeen.has(m.title));
    maintenanceSeen = new Set([...maintenanceSeen, ...maintenance.map((m) => m.title)]);
    // Personalised: mark notices that mention assets the user holds on the connected exchange.
    const held = await okx
      .balances()
      .then((b) => b.filter((x) => Number(x.eq) > 0).map((x) => x.ccy))
      .catch(() => [] as string[]);
    const assets = [...new Set([...held, okx.asset.split('-')[0] ?? 'BTC'])];
    const items = [
      ...maintenance.map((m) => ({ title: `Maintenance: ${m.title}` })),
      ...fresh.map((a) => {
        const mine = affectedAssets(a.title, assets);
        return {
          title: mine.length ? `★ Your assets (${mine.join(', ')}): ${a.title}` : a.title,
          url: a.url,
        };
      }),
    ];
    runtime.watchNews('OKX', items);
    if (items.length && watchChannel) {
      await bot.api.sendMessage(
        watchChannel,
        [
          '🛰 Glayr Watch · OKX official notices',
          ...items.map((i) => ('url' in i ? `• ${i.title}\n  ${i.url}` : `• ${i.title}`)),
          'Source: OKX public announcements and system status API.',
        ].join('\n'),
      );
    }
    return `OKX notices: ${items.length} new${baseline ? ' (baseline)' : ''}.`;
  } catch (e) {
    console.error('[glayr] announcements failed:', (e as Error).message);
    return `Announcements failed: ${(e as Error).message}`;
  }
}
void runAnnouncements();
const announceTimer = setInterval(() => void runAnnouncements(), 30 * 60_000);

async function postToWatchChannel(lines: string[]): Promise<void> {
  if (watchChannel)
    await bot.api.sendMessage(watchChannel, lines.join('\n')).catch(() => undefined);
}

// Watch: economic announcements — Federal Reserve speeches and monetary-policy releases (official RSS).
async function runFed(): Promise<string> {
  try {
    const now = Date.now();
    const toAnn = (src: Awaited<ReturnType<typeof fetchFedFeed>>, type: string) =>
      src.map((i) => ({ annType: type, title: i.title, url: i.link, pTime: i.published }));
    const speeches = ingestAnnouncements(
      db,
      'fed-speech',
      toAnn(await fetchFedFeed('speeches'), 'speech'),
      now,
      () => true,
    );
    const policy = ingestAnnouncements(
      db,
      'fed-policy',
      toAnn(await fetchFedFeed('policy'), 'policy'),
      now,
      () => true,
    );
    const items = [
      ...policy.fresh.map((a) => ({ title: `Fed policy: ${a.title}`, url: a.url })),
      ...speeches.fresh.map((a) => ({ title: `Fed speech: ${a.title}`, url: a.url })),
    ];
    runtime.watchNews('Fed', items);
    if (items.length) {
      await postToWatchChannel([
        '🛰 Glayr Watch · economic announcements',
        ...items.map((i) => `• ${i.title}\n  ${i.url}`),
        'Source: Federal Reserve official RSS feeds.',
      ]);
    }
    return `Fed: ${items.length} new.`;
  } catch (e) {
    console.error('[glayr] fed feeds failed:', (e as Error).message);
    return `Fed feeds failed: ${(e as Error).message}`;
  }
}
void runFed();
const fedTimer = setInterval(() => void runFed(), 30 * 60_000);

// Watch: fake-support campaigns from Glayr's own anonymised detections and user reports.
const campaignTimer = setInterval(() => {
  for (const c of detectCampaigns(db, Date.now())) {
    const title = `New security warning: fake ${c.brand} support accounts targeting Telegram users`;
    runtime.watchNews('Glayr', [{ title }]);
    void postToWatchChannel([
      `🛰 Glayr Watch · ${title}`,
      `${c.count} high-risk messages impersonating ${c.brand} in the last 24 h (anonymised Glayr detections and user reports).`,
      `${c.brand} staff never DM first. Never share codes or recovery phrases.`,
    ]);
  }
}, 5 * 60_000);

// Event: the FOMC decision day from the official Fed calendar. One hour before 2 p.m. New York: a notice. Fifteen
// minutes before, if the user's policy allows it, an armed session pauses entries (stops kept, re-arm required).
let fomc: FomcMeeting[] = [];
const fomcAnnounced = new Set<string>();
async function refreshFomc(): Promise<void> {
  const y = new Date().getUTCFullYear();
  fomc = [
    ...(await fetchFomcMeetings(y).catch(() => [])),
    ...(await fetchFomcMeetings(y + 1).catch(() => [])),
  ];
}
void refreshFomc();
const fomcRefreshTimer = setInterval(() => void refreshFomc(), 24 * 3600_000);
const fomcTimer = setInterval(() => {
  const now = Date.now();
  for (const m of fomc) {
    const at = fomcStatementTime(m.decisionDay);
    const toGo = at - now;
    if (toGo <= 60 * 60_000 && toGo > 15 * 60_000 && !fomcAnnounced.has(`${m.label}:notice`)) {
      fomcAnnounced.add(`${m.label}:notice`);
      runtime.watchNews('Fed', [
        { title: `FOMC rate decision approaching (${m.label}, 2 p.m. New York)` },
      ]);
    }
    if (toGo <= 15 * 60_000 && toGo > -30 * 60_000 && !fomcAnnounced.has(`${m.label}:pause`)) {
      fomcAnnounced.add(`${m.label}:pause`);
      if (readPolicy().eventAutoPause) void runtime.onMarketEvent(['FOMC decision']);
    }
  }
}, 60_000);

// Glayr Meet (P1-5): while a meet is open, read each new BSC testnet block (no eth_getLogs there).
const meetTo = env.MEET_RECEIVE_ADDRESS || undefined;
const meetReader =
  env.TUSDT_ADDRESS && env.BSC_TESTNET_RPC_URL && meetTo && isAddress(env.TUSDT_ADDRESS)
    ? new BscTestnetReader({ rpcUrl: env.BSC_TESTNET_RPC_URL, token: env.TUSDT_ADDRESS })
    : undefined;
let meetScanned: bigint | undefined;
let meetSeen: SeenTransfer[] = [];
let meetRecv = meetTo ?? '';
async function startMeetNow(
  amountText: string,
  from: string,
  opts: { to?: string; durationMin?: number; contact?: number } = {},
): Promise<string> {
  if (!meetReader || !meetTo)
    return 'Meet is not set up: TUSDT_ADDRESS / MEET_RECEIVE_ADDRESS missing.';
  const amount = parseTokenAmount(amountText);
  if (!amount) return 'Amount must be a positive number, e.g. /meet 25 0x…';
  const head = await meetReader.head();
  meetScanned = head;
  meetSeen = [];
  const to = opts.to ?? meetTo;
  const deposit = env.OKX_DEPOSIT_ADDRESS ?? '';
  const exchangeDeposit = deposit !== '' && to.toLowerCase() === deposit.toLowerCase();
  runtime.startMeet(amount, from, to, head + 1n, num('MEET_CONFIRMATIONS', 12), {
    durationMin: opts.durationMin ?? 30,
    ...(opts.contact !== undefined ? { contact: opts.contact } : {}),
    exchangeDeposit,
  });
  meetRecv = to;
  return [
    `Meet started for ${opts.durationMin ?? 30} min: waiting for ${formatTokenAmount(amount)} tUSDT.`,
    `Asset: tUSDT (contract ${env.TUSDT_ADDRESS}) · Network: BSC testnet, chain 97 (checked)`,
    `Payer must send from: ${from}`,
    `Receiving address: ${to}${exchangeDeposit ? ' (your exchange deposit address)' : ''}`,
    ...(opts.contact !== undefined ? [`Emergency contact for this meet: ${opts.contact}`] : []),
    'The glasses show the status. Hand nothing over until they say "Arrived · final · right sender".',
  ].join('\n');
}
let meetBusy = false;
// Supabase: permanent record of receipts, masked evidence and audit (optional; SQLite stays the engine).
const replicator =
  env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
    ? new SupabaseReplicator(db, { url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_ROLE_KEY })
    : undefined;
console.log(
  `[glayr] Supabase record: ${replicator ? 'on' : 'off (no SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)'}`,
);
let replicating = false;
const replicateTimer = setInterval(() => {
  if (!replicator || replicating) return;
  replicating = true;
  replicator
    .syncOnce()
    .catch((e) => console.error('[glayr] Supabase sync failed:', (e as Error).message))
    .finally(() => (replicating = false));
}, 30_000);

const meetTimer = setInterval(() => {
  if (meetBusy || !meetReader || !meetTo || meetScanned === undefined || !runtime.activeMeet())
    return;
  // activeMeet() above also ends the meet when its session time runs out.
  meetBusy = true;
  void (async () => {
    try {
      const head = await meetReader.head();
      for (let b = meetScanned! + 1n; b <= head && b <= meetScanned! + 15n; b++) {
        meetSeen.push(...(await meetReader.transfersTo(b, meetRecv)));
        meetScanned = b;
      }
      runtime.meetObserve(meetSeen, head);
    } catch (e) {
      console.error('[glayr] meet poll failed:', (e as Error).message);
    } finally {
      meetBusy = false;
    }
  })();
}, 3000);

// chat_member must be listed explicitly to be delivered (Bot API 10.5, getUpdates allowed_updates).
bot
  .start({
    drop_pending_updates: false,
    allowed_updates: [
      'message',
      'callback_query',
      'chat_member',
      'my_chat_member',
      'business_connection',
      'business_message',
      'edited_business_message',
      'deleted_business_messages',
      'guest_message',
      'pre_checkout_query',
    ],
  })
  .catch((e: unknown) => {
    console.error('[glayr] bot stopped:', (e as Error).message);
  });
console.log('[glayr] Telegram bot polling');

async function shutdown(sig: string): Promise<void> {
  // Deliberately NO disarm here: if the server goes down while ARMED, the exchange must cancel by itself.
  console.log(
    `[glayr] ${sig}: stopping. Exchange timer left as-is (it fires on its own if armed).`,
  );
  clearInterval(ticker);
  clearInterval(watchTimer);
  clearInterval(announceTimer);
  clearInterval(fedTimer);
  clearInterval(campaignTimer);
  clearInterval(fomcRefreshTimer);
  clearInterval(fomcTimer);
  clearInterval(meetTimer);
  clearInterval(replicateTimer);
  await bot.stop().catch(() => undefined);
  await app.close().catch(() => undefined);
  db.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
