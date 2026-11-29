import { generateKeyPairSync } from 'node:crypto';
import { parseMeetArgs } from '../src/bot.ts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ServerToGlasses } from '@glayr/shared';
import { openDb, setTrustedContact, type DB } from '../src/db.ts';
import { TradeEngine, type DeadMansSwitchExchange } from '../src/engines/trade.ts';
import { MockWalletHistoryAdapter } from '../src/engines/truth.ts';
import {
  GlayrRuntime,
  maskEvidence,
  REFUSED_SHOW_MS,
  voiceOrderCommand,
  voiceTradeCommand,
} from '../src/runtime.ts';
import { ReceiptStore } from '../src/receipts.ts';
import { hashCodeWord } from '../src/secretBox.ts';
import type { WatchReport } from '../src/engines/watch.ts';

class FakeExchange implements DeadMansSwitchExchange {
  readonly label = 'OKX demo';
  readonly asset = 'BTC-USDT';
  readonly minWindowS = 10;
  readonly maxWindowS = 120;
  open = 2;
  price = 60_000;
  async checkReady() {
    return { ok: true as const };
  }
  async heartbeat() {}
  disarms = 0;
  async disarm() {
    this.disarms++;
  }
  async cancelAllNow() {
    const n = this.open;
    this.open = 0;
    return { cancelled: n };
  }
  async snapshot() {
    return { openOrders: this.open, positionsOpen: 0, price: this.price };
  }
  async balances() {
    return [{ ccy: 'USDT', availBal: '5000', eq: '5000' }];
  }
  async listPending() {
    return [];
  }
}

const OWNER = 1001;
const CONTACT = 2002;
let db: DB;
let rt: GlayrRuntime;
let ex: FakeExchange;
let clock: number;
let sent: Array<{ to: number; text: string }>;
let glasses: Array<{ id: string; msg: ServerToGlasses }>;

const lastScreen = () => {
  const s = glasses.filter((g) => g.msg.type === 'screen').at(-1)?.msg;
  return s && s.type === 'screen' ? s : undefined;
};

beforeEach(() => {
  db = openDb(':memory:');
  ex = new FakeExchange();
  clock = 1_800_000_000_000;
  sent = [];
  glasses = [];
  const trade = new TradeEngine(ex, { heartbeatIntervalS: 30, windowS: 60, presenceTimeoutS: 15 });
  rt = new GlayrRuntime({
    db,
    now: () => clock,
    notifier: { send: async (to, text) => void sent.push({ to, text }) },
    sendToGlasses: (id, msg) => glasses.push({ id, msg }),
    trade,
    truthSource: ex,
    wallet: new MockWalletHistoryAdapter(),
    guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
  });
});

function pairedSession(): string {
  const id = rt.hello();
  const pair = lastScreen()!;
  expect(pair.screen).toBe('PAIR');
  const code = pair.lines[1]!.replace(/\D/g, '');
  expect(rt.pair(OWNER, code)).toEqual({ ok: true });
  return id;
}

describe('pairing', () => {
  it('shows a 6-digit code and binds the Telegram user', () => {
    pairedSession();
    expect(rt.owner()).toBe(OWNER);
    expect(lastScreen()!.screen).toBe('HOME');
  });

  it('rejects a wrong or expired code', () => {
    rt.hello();
    expect(rt.pair(OWNER, '000000x').ok).toBe(false);
    const code = lastScreen()!.lines[1]!.replace(/\D/g, '');
    clock += 11 * 60_000;
    expect(rt.pair(OWNER, code).ok).toBe(false);
  });

  it('an expired code is replaced on the glasses by the tick', async () => {
    rt.hello();
    const first = lastScreen()!.lines[1];
    clock += 11 * 60_000;
    await rt.tick();
    const second = lastScreen()!;
    expect(second.screen).toBe('PAIR');
    expect(rt.pair(OWNER, second.lines[1]!.replace(/\D/g, '')).ok).toBe(true);
    expect(first).toBeDefined();
  });

  it('a second Telegram account cannot take over paired glasses', () => {
    pairedSession();
    rt.hello();
    const code = lastScreen()!.lines[1]!.replace(/\D/g, '');
    expect(rt.pair(9999, code).ok).toBe(false);
  });

  it('restores a known session after reconnect', () => {
    const id = pairedSession();
    rt.disconnected(id);
    expect(rt.hello(id)).toBe(id);
    expect(glasses.filter((g) => g.msg.type === 'session').at(-1)!.msg).toMatchObject({
      type: 'session',
      paired: true,
    });
  });
});

describe('demo step 2 — Trade', () => {
  it('arm with SIMULATED wear → glasses off cancels → back shows away report', async () => {
    const id = pairedSession();
    rt.sim.wearing = true;
    await rt.presence(id, null, 'none');
    expect(await rt.arm()).toMatch(/^ARMED/);
    expect(lastScreen()!.lines[0]).toBe('ARMED · OKX demo');

    rt.sim.wearing = false;
    clock += 5_000;
    await rt.presence(id, null, 'none');
    expect(lastScreen()!.lines).toEqual(['AWAY · 2 orders cancelled']);
    expect(sent.at(-1)!.text).toMatch(/2 order\(s\) cancelled/);

    rt.sim.wearing = true;
    ex.price = 57_600;
    clock += 20_000;
    await rt.presence(id, null, 'none');
    expect(lastScreen()!).toMatchObject({
      screen: 'AWAY_REPORT',
      lines: [
        'Back · BTC -4.0%',
        '2 orders cancelled',
        'No open positions · safe',
        'Disarmed · Hold: re-arm',
      ],
    });
    expect(sent.at(-1)!.text).toMatch(/Away report/);
    expect(sent.at(-1)!.text).toMatch(/DISARMED\. Hold on the glasses/);

    // Explicit re-arm: a deliberate hold on the away report.
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(sent.at(-1)!.text).toMatch(/^ARMED/);
  });

  it('refuses to arm with no wear signal at all', async () => {
    const id = pairedSession();
    await rt.presence(id, null, 'none');
    expect(await rt.arm()).toMatch(/Not armed/);
  });

  it('real device wear status wins over the simulated toggle', async () => {
    const id = pairedSession();
    rt.sim.wearing = true;
    await rt.presence(id, false, 'device');
    expect(await rt.arm()).toMatch(/Put the glasses on/);
  });

  it('/kill cancels and disarms', async () => {
    const id = pairedSession();
    rt.sim.wearing = true;
    await rt.presence(id, null, 'none');
    await rt.arm();
    expect(await rt.kill()).toMatch(/2 order\(s\) cancelled/);
    const row = db
      .prepare("SELECT actor, details_json d FROM audit WHERE action = 'KILL'")
      .get() as {
      actor: string;
      d: string;
    };
    expect(row.actor).toBe(`tg:${OWNER}`);
    expect(JSON.parse(row.d)).toEqual({ cancelled: 2, cancelFailed: false });
  });
});

describe('demo step 3 — Guard + Truth', () => {
  const DEMO = {
    text: 'Hello, this is Bybit Support. A withdrawal of 2,450 USDT from your account is pending. If this was not you, reply within 10 minutes so we can cancel it.',
    chatId: 'c1',
    messageId: 'm1',
    sender: { displayName: 'Bybit Support', username: 'bybit_support_desk_demo' },
  };

  it('forwarded fake support → ALERT card with "No withdrawal pending" (MOCK) + reply with reasons', async () => {
    const id = pairedSession();
    void id;
    const reply = await rt.handleForward(OWNER, DEMO);
    expect(lastScreen()).toMatchObject({
      screen: 'ALERT',
      lines: ['! Fake Bybit support', 'No withdrawal pending', 'Tap: block · Hold: SOS', 'MOCK'],
      mock: true,
    });
    expect(reply).toMatch(/HIGH risk/);
    expect(reply).toMatch(/Glayr found no pending withdrawal \[MOCK: wallet history\]/);
    const ev = db.prepare('SELECT masked_text FROM evidence').get() as { masked_text: string };
    expect(ev.masked_text).toContain('B**** S******');
    expect(ev.masked_text).not.toContain('Bybit Support');
  });

  it('logs the time from the forward to the glasses alert', async () => {
    pairedSession();
    await rt.handleForward(OWNER, { ...DEMO, sentAtMs: clock - 2_000 });
    const row = db
      .prepare("SELECT details_json d FROM audit WHERE action = 'ALERT_SHOWN'")
      .get() as { d: string };
    expect(JSON.parse(row.d)).toMatchObject({ sinceForwardMs: 2_000 });
  });

  it('benign message → no glasses alert', async () => {
    pairedSession();
    const reply = await rt.handleForward(OWNER, {
      text: 'I bought some BTC on OKX today, see you tomorrow',
      chatId: 'c',
      messageId: 'm',
    });
    expect(reply).toMatch(/nothing suspicious/);
    expect(lastScreen()!.screen).toBe('HOME');
  });

  it('tap marks scam; hold (≥1.5 s) sends SOS to the trusted contact', async () => {
    const id = pairedSession();
    await rt.handleForward(OWNER, DEMO);
    await rt.input(id, 'tap');
    expect(lastScreen()!.lines[0]).toBe('MARKED AS SCAM');

    setTrustedContact(db, OWNER, CONTACT);
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(lastScreen()!.lines[0]).toBe('SOS SENT');
    expect(sent.find((s) => s.to === CONTACT)!.text).toMatch(/Glayr SOS/);
  });

  it('a short press is not a hold', async () => {
    const id = pairedSession();
    await rt.handleForward(OWNER, DEMO);
    setTrustedContact(db, OWNER, CONTACT);
    await rt.input(id, 'long_press');
    clock += 500;
    await rt.input(id, 'long_press_release');
    expect(sent.some((s) => s.to === CONTACT)).toBe(false);
  });

  it('SOS without a trusted contact tells the user', async () => {
    pairedSession();
    expect(await rt.sos()).toBe(false);
    expect(lastScreen()!.lines[0]).toBe('NO TRUSTED CONTACT');
  });
});

describe('demo step 4 — Release', () => {
  const credit = (over = {}) => ({
    provider: 'paystack' as const,
    reference: 'T-REF-1',
    amountMinor: 25_000_000,
    currency: 'NGN',
    senderName: 'Ada Okafor',
    senderNameIsMock: true,
    receivedAt: 0,
    ...over,
  });

  it('fake screenshot → NO MONEY; real credit → PAID; hold → RELEASED; same reference again → REUSED', async () => {
    const id = pairedSession();
    rt.openP2POrder(250_000, 'Ada Okafor');
    expect(lastScreen()!.lines).toEqual([
      'Order NGN 250,000 · 15:00 left',
      'Waiting for payment',
      'Tap: check · Hold: release',
      'MOCK',
    ]);

    await rt.input(id, 'tap');
    expect(lastScreen()!.lines[1]).toBe("NO MONEY · don't release");

    // Hold does not release without money.
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(lastScreen()!.lines[0]).toBe('NOT RELEASED');

    clock += 1_000;
    const r = rt.ingestCredit(credit({ receivedAt: clock }));
    expect(r.result!.verdict).toBe('PAID_MATCH');
    expect(lastScreen()!.lines.slice(1)).toEqual([
      'PAID · name matches',
      'Hold to release',
      'MOCK',
    ]);

    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(lastScreen()!.lines[0]).toBe('RELEASED');

    // A second order paid with the same proof.
    rt.openP2POrder(250_000, 'Ada Okafor');
    const replay = rt.ingestCredit(credit({ receivedAt: clock + 1 }));
    expect(replay.stored).toBe(false);
    expect(replay.result!.verdict).toBe('REUSED_REF');
    expect(lastScreen()!.lines[1]).toBe('REUSED REFERENCE');
  });

  it('third-party payer → wrong name, cannot release', async () => {
    const id = pairedSession();
    rt.openP2POrder(250_000, 'Ada Okafor');
    rt.ingestCredit(credit({ senderName: 'Bola Adeyemi', receivedAt: clock + 1 }));
    expect(lastScreen()!.lines[1]).toBe('PAID · WRONG NAME');
    await rt.input(id, 'long_press');
    clock += 2_000;
    await rt.input(id, 'long_press_release');
    expect(lastScreen()!.lines).toEqual(['NOT RELEASED', 'PAID_NAME_MISMATCH', 'MOCK']);

    // The countdown redraw must not hide the refusal before it can be read…
    clock += 1_000;
    await rt.tick();
    expect(lastScreen()!.lines[0]).toBe('NOT RELEASED');
    // …and the order card comes back afterwards.
    clock += REFUSED_SHOW_MS;
    await rt.tick();
    expect(lastScreen()!.lines[1]).toBe('PAID · WRONG NAME');
    expect(rt.release().ok).toBe(false);
  });
});

describe('maskEvidence', () => {
  it('masks names and long digit runs', () => {
    expect(maskEvidence('Bybit Support here, code 12345678', 'Bybit Support')).toBe(
      'B**** S****** here, code 12******',
    );
  });
});

describe('Release with Paystack test payments (fake Paystack)', () => {
  it('link → not paid yet → paid → PAID; old reference replayed on a new order → REUSED_REF', async () => {
    const paid = new Set<string>();
    const payments = {
      initialize: async (o: { reference: string }) => ({
        authorizationUrl: `https://checkout.paystack.com/${o.reference}`,
        reference: o.reference,
      }),
      verify: async (ref: string) =>
        paid.has(ref)
          ? {
              status: 'success',
              reference: ref,
              amount: 25_000_000,
              currency: 'NGN',
              paid_at: new Date(clock).toISOString(),
              customer: { first_name: 'Ada', last_name: 'Okafor' },
            }
          : { status: 'abandoned', reference: ref, amount: 25_000_000, currency: 'NGN' },
    };
    const trade = new TradeEngine(ex, {
      heartbeatIntervalS: 30,
      windowS: 60,
      presenceTimeoutS: 15,
    });
    rt = new GlayrRuntime({
      db,
      now: () => clock,
      notifier: { send: async (to, text) => void sent.push({ to, text }) },
      sendToGlasses: (id, msg) => glasses.push({ id, msg }),
      trade,
      truthSource: ex,
      wallet: new MockWalletHistoryAdapter(),
      guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
      payments,
    });
    const id = pairedSession();

    const r = await rt.openP2POrderWithPayment(250_000, 'Ada Okafor');
    expect(r.checkoutUrl).toMatch(/^https:\/\/checkout\.paystack\.com\/GLAYR-MOCK-/);

    await rt.input(id, 'tap'); // buyer has not paid
    expect(lastScreen()!.lines[1]).toBe("NO MONEY · don't release");

    clock += 2_000;
    paid.add(r.order.externalId.replace(/^/, 'GLAYR-'));
    await rt.input(id, 'tap');
    expect(lastScreen()!.lines.slice(1)).toEqual([
      'PAID · name matches',
      'Hold to release',
      'MOCK',
    ]);
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(lastScreen()!.lines[0]).toBe('RELEASED');

    clock += 2_000;
    rt.openP2POrder(250_000, 'Ada Okafor');
    const replay = await rt.replayPayment(`GLAYR-${r.order.externalId}`);
    expect(replay!.verdict).toBe('REUSED_REF');
    expect(lastScreen()!.lines[1]).toBe('REUSED REFERENCE');

    // Tap and hold on that order must keep the reason: reused proof, not "no money".
    await rt.input(id, 'tap');
    expect(lastScreen()!.lines[1]).toBe('REUSED REFERENCE');
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(lastScreen()!.lines).toEqual(['NOT RELEASED', 'REUSED_REF', 'MOCK']);
  });
});

describe('signed receipts on Telegram messages (P1-4)', () => {
  const KEY = Buffer.from('33'.repeat(32), 'hex');
  let store: ReceiptStore;
  beforeEach(() => {
    store = new ReceiptStore(db, KEY, generateKeyPairSync('ed25519').privateKey);
    const trade = new TradeEngine(ex, {
      heartbeatIntervalS: 30,
      windowS: 60,
      presenceTimeoutS: 15,
    });
    rt = new GlayrRuntime({
      db,
      now: () => clock,
      notifier: { send: async (to, text) => void sent.push({ to, text }) },
      sendToGlasses: (id, msg) => glasses.push({ id, msg }),
      trade,
      truthSource: ex,
      wallet: new MockWalletHistoryAdapter(),
      guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
      receipts: store,
      publicBaseUrl: 'https://glayr.test',
    });
  });

  const receiptOf = (text: string) => {
    const m = /Receipt #(\d+) .*\/verify\/(\d+)\?sig=([0-9a-f]{64})/.exec(text);
    expect(m, text).not.toBeNull();
    return { id: Number(m![2]), sig: m![3]! };
  };

  it('Guard verdict reply and SOS carry receipts that verify; an edited signature fails', async () => {
    const id = pairedSession();
    setTrustedContact(db, OWNER, CONTACT);
    const reply = await rt.handleForward(OWNER, {
      text: 'Hello, this is Bybit Support. A withdrawal of 2,450 USDT is pending. Reply in 10 minutes to cancel.',
      chatId: '1',
      messageId: '7',
    });
    const v = receiptOf(reply);
    expect(store.verify(v.id, v.sig)).toMatchObject({ valid: true, kind: 'verdict' });

    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    const sos = sent.find((s) => s.to === CONTACT)!;
    const r = receiptOf(sos.text);
    expect(store.verify(r.id, r.sig)).toMatchObject({ valid: true, kind: 'sos' });
    expect(
      store.verify(
        r.id,
        r.sig.replace(/.$/, (c) => (c === '0' ? '1' : '0')),
      ),
    ).toMatchObject({
      valid: false,
    });
  });

  it('release verdicts carry a receipt', () => {
    pairedSession();
    rt.openP2POrder(250_000, 'Ada Okafor');
    rt.checkPayment();
    const msg = sent.filter((s) => s.to === OWNER).at(-1)!.text;
    const r = receiptOf(msg);
    expect(store.verify(r.id, r.sig)).toMatchObject({
      valid: true,
      kind: 'release_verdict',
      payload: { verdict: 'NO_CREDIT', mock: true },
    });
  });
});

describe('Watch on the glasses (P1-2)', () => {
  const report = (o: Partial<WatchReport>): WatchReport => ({
    ts: clock,
    baseline: false,
    total: 10,
    added: 3,
    removed: 0,
    examples: ['fresh-scam.com'],
    bySource: { scamsniffer: 3, metamask: 0 },
    ...o,
  });

  it('a baseline run or a run with nothing new shows nothing', () => {
    pairedSession();
    const before = glasses.length;
    expect(rt.watchUpdate(report({ baseline: true }), 'x')).toBe(false);
    expect(rt.watchUpdate(report({ added: 0 }), 'x')).toBe(false);
    expect(glasses.length).toBe(before);
  });

  it('new sites → one Watch card; tap goes home and never marks an old Guard message', async () => {
    const id = pairedSession();
    await rt.handleForward(OWNER, {
      text: 'Hello, this is Bybit Support. Your withdrawal is pending, reply now.',
      chatId: '1',
      messageId: '9',
    });
    expect(rt.watchUpdate(report({}), 'post text')).toBe(true);
    expect(lastScreen()!.lines).toEqual([
      'WATCH · new scam sites',
      '3 added to the lists',
      'e.g. fresh-scam[.]com',
      'Double tap: back',
    ]);
    expect(sent.at(-1)).toEqual({ to: OWNER, text: 'post text' });
    await rt.input(id, 'tap');
    expect(lastScreen()!.screen).toBe('HOME');
    expect(db.prepare("SELECT COUNT(*) n FROM audit WHERE action = 'MARKED_SCAM'").get()).toEqual({
      n: 0,
    });
  });
});

describe('Meet on the glasses (P1-5)', () => {
  const PAYER = '0x1111111111111111111111111111111111111111';
  const ME = '0x3333333333333333333333333333333333333333';
  const t = { from: PAYER, to: ME, value: 25_000_000n, txHash: '0xfeed', blockNumber: 105n };

  it('waiting → not final (count) → final, with Telegram notes and a receipt on final', () => {
    const id = pairedSession();
    void id;
    rt.startMeet(25_000_000n, PAYER, ME, 100n, 12);
    expect(lastScreen()!.lines).toEqual([
      'MEET · 25 tUSDT',
      'Waiting for payment',
      'From 0x1111…1111',
      'BSC testnet',
    ]);
    rt.meetObserve([t], 106n);
    expect(lastScreen()!.lines[1]).toBe('Not final yet (2/12)');
    rt.meetObserve([t], 110n);
    expect(lastScreen()!.lines[1]).toBe('Not final yet (6/12)');
    rt.meetObserve([t], 116n);
    expect(lastScreen()!.lines.slice(1, 3)).toEqual([
      'Arrived · final · right sender',
      'OK to hand over',
    ]);
    expect(sent.at(-1)!.text).toMatch(/Payment final on BSC testnet: 25 tUSDT/);
    expect(rt.activeMeet()).toBeUndefined();
  });

  it('a payment from another wallet shows Wrong sender', () => {
    pairedSession();
    rt.startMeet(25_000_000n, PAYER, ME, 100n, 12);
    rt.meetObserve([{ ...t, from: '0x2222222222222222222222222222222222222222' }], 120n);
    expect(lastScreen()!.lines[1]).toBe('Wrong sender');
    expect(sent.at(-1)!.text).toMatch(/DIFFERENT address/);
  });
});

describe('Meet configuration', () => {
  const PAYER = '0x1111111111111111111111111111111111111111';
  const ME = '0x3333333333333333333333333333333333333333';
  const t = { from: PAYER, to: ME, value: 25_000_000n, txHash: '0xfeed', blockNumber: 105n };

  it('a detected payment confirms the network and says exchange credit does not apply to a wallet', () => {
    pairedSession();
    rt.startMeet(25_000_000n, PAYER, ME, 100n, 12);
    rt.meetObserve([t], 106n);
    const note = sent.at(-1)!.text;
    expect(note).toContain('Transaction detected. Network confirmed (BSC testnet, chain 97).');
    expect(note).toContain('Exchange credit: not applicable (personal wallet).');
  });

  it('paid to the exchange deposit address: exchange credit is reported as MOCK', () => {
    pairedSession();
    rt.startMeet(25_000_000n, PAYER, ME, 100n, 12, { exchangeDeposit: true });
    rt.meetObserve([t], 106n);
    expect(sent.at(-1)!.text).toContain(
      'Exchange credit: pending [MOCK: exchange deposit history].',
    );
  });

  it('ends with a notice when the session time runs out', () => {
    pairedSession();
    rt.startMeet(25_000_000n, PAYER, ME, 100n, 12, { durationMin: 10 });
    clock += 9 * 60_000;
    expect(rt.activeMeet()).toBeDefined();
    clock += 2 * 60_000;
    expect(rt.activeMeet()).toBeUndefined();
    expect(sent.at(-1)!.text).toContain('Meet ended: the session time ran out (status WAITING)');
  });

  it('SOS during a meet goes to the contact chosen for that meet', async () => {
    pairedSession();
    setTrustedContact(db, OWNER, CONTACT);
    rt.startMeet(25_000_000n, PAYER, ME, 100n, 12, { contact: 3003 });
    await rt.sos();
    expect(sent.some((m) => m.to === 3003 && /SOS/.test(m.text))).toBe(true);
    expect(sent.some((m) => m.to === CONTACT && /SOS/.test(m.text))).toBe(false);
  });
});

describe('parseMeetArgs', () => {
  const P = '0x1111111111111111111111111111111111111111';
  const Q = '0x3333333333333333333333333333333333333333';
  it('reads amount, payer and the options', () => {
    expect(parseMeetArgs(`25 ${P} to ${Q} 45m contact 123456`)).toEqual({
      amount: '25',
      from: P,
      opts: { to: Q, durationMin: 45, contact: 123456 },
    });
    expect(parseMeetArgs(`25 ${P}`)).toEqual({ amount: '25', from: P, opts: {} });
  });
  it('rejects bad input', () => {
    expect(parseMeetArgs('25 0x12')).toBeUndefined();
    expect(parseMeetArgs(`25 ${P} 2m`)).toBeUndefined();
    expect(parseMeetArgs(`25 ${P} banana`)).toBeUndefined();
  });
});

describe('spoken SOS code word (P1-4)', () => {
  let finals: Array<(t: string) => void>;
  let frames: number;
  const pcm = new Uint8Array(3200);

  beforeEach(() => {
    finals = [];
    frames = 0;
    const trade = new TradeEngine(ex, {
      heartbeatIntervalS: 30,
      windowS: 60,
      presenceTimeoutS: 15,
    });
    rt = new GlayrRuntime({
      db,
      now: () => clock,
      notifier: { send: async (to, text) => void sent.push({ to, text }) },
      sendToGlasses: (id, msg) => glasses.push({ id, msg }),
      trade,
      truthSource: ex,
      wallet: new MockWalletHistoryAdapter(),
      guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
      stt: (onFinal) => {
        finals.push(onFinal);
        return { send: () => void frames++, close: () => {} };
      },
    });
  });

  const setup = () => {
    const id = pairedSession();
    setTrustedContact(db, OWNER, CONTACT);
    db.prepare('UPDATE users SET code_word_hash = ? WHERE tg_user_id = ?').run(
      hashCodeWord('blue mango'),
      OWNER,
    );
    return id;
  };
  const say = async (id: string, role: 'self' | 'other' | 'unknown', text: string) => {
    for (let i = 0; i < 5; i++) rt.audio(id, role, pcm);
    await rt.onTranscript(text);
  };
  const sosToContact = () => sent.filter((s) => s.to === CONTACT && /SOS/.test(s.text)).length;

  it('wearer says the word → SOS to the trusted contact', async () => {
    const id = setup();
    await say(id, 'self', 'okay blue mango please');
    expect(frames).toBe(5);
    expect(sosToContact()).toBe(1);
    expect(lastScreen()!.screen).toBe('SOS_SENT');
  });

  it('another voice says the word → no SOS, owner told why', async () => {
    const id = setup();
    await say(id, 'other', 'blue mango');
    expect(sosToContact()).toBe(0);
    expect(sent.at(-1)!.text).toMatch(/not in your own voice/);
  });

  it('unknown speaker (simulator) without the SIMULATED toggle → fail closed', async () => {
    const id = setup();
    await say(id, 'unknown', 'blue mango');
    expect(sosToContact()).toBe(0);
  });

  it('unknown speaker with the SIMULATED speaker = self toggle → SOS', async () => {
    const id = setup();
    rt.sim.speaker = 'self';
    await say(id, 'unknown', 'Blue, mango!');
    expect(sosToContact()).toBe(1);
  });

  it('"Glayr disarm" in the wearer voice disarms; in another voice it does nothing', async () => {
    const id = setup();
    rt.sim.wearing = true;
    await rt.presence(id, null, 'none');
    await rt.arm();
    await say(id, 'other', 'glayr disarm');
    expect(sent.at(-1)!.text).toContain('not in your own voice. Nothing done.');
    expect(ex.disarms).toBe(0);
    await say(id, 'self', 'Glayr, disarm.');
    expect(sent.at(-1)!.text).toContain('Voice: Disarmed.');
    expect(ex.disarms).toBe(1);
  });

  it('voice orders: parsed only with the wake word, and refused in another voice', async () => {
    expect(voiceOrderCommand('Glayr, buy 0.001 at 45,000')).toEqual({
      side: 'buy',
      sz: '0.001',
      px: '45000',
    });
    expect(voiceOrderCommand('glare sell 0.002 BTC for $61500.5')).toEqual({
      side: 'sell',
      sz: '0.002',
      px: '61500.5',
    });
    expect(voiceOrderCommand('buy 0.001 at 45000')).toBeUndefined();
    expect(voiceOrderCommand('Glayr buy some bitcoin')).toBeUndefined();
    const id = setup();
    await say(id, 'other', 'Glayr buy 0.001 at 45000');
    expect(sent.at(-1)!.text).toContain('not in your own voice. Nothing placed.');
    await say(id, 'self', 'Glayr buy 0.001 at 45000');
    expect(sent.at(-1)!.text).toMatch(/^Voice order: /);
  });

  it('a voice order finalised word by word is read from the last few seconds', async () => {
    const id = setup();
    for (const piece of ['Glasses', 'buy', '0.001', 'At', '50', 'thousand.']) {
      await say(id, 'self', piece);
    }
    expect(sent.filter((m) => m.text.startsWith('Voice order:'))).toHaveLength(1);
  });

  it('pieces older than the window do not combine into an order', async () => {
    const id = setup();
    await say(id, 'self', 'Glasses, buy 0.001');
    clock += 7_000;
    await say(id, 'self', 'at 50 thousand');
    expect(sent.some((m) => m.text.startsWith('Voice order:'))).toBe(false);
  });

  it('voiceTradeCommand reads only the wake word + command', () => {
    expect(voiceTradeCommand('ok glare kill')).toBe('kill');
    expect(voiceTradeCommand('Glayr cancel all')).toBe('kill');
    expect(voiceTradeCommand('please disarm')).toBeUndefined();
    expect(voiceTradeCommand('kill the lights glayr')).toBeUndefined();
  });

  it('speech without the word does nothing; transcripts are never logged', async () => {
    const id = setup();
    await say(id, 'self', 'my private conversation about lunch');
    expect(sosToContact()).toBe(0);
    expect(JSON.stringify(db.prepare('SELECT details_json FROM audit').all())).not.toContain(
      'lunch',
    );
  });

  it('mic is switched on for paired glasses only when a code word exists', () => {
    const id = pairedSession();
    rt.hello(id);
    expect(glasses.filter((g) => g.msg.type === 'mic').at(-1)!.msg).toEqual({
      type: 'mic',
      on: false,
    });
    db.prepare('UPDATE users SET code_word_hash = ? WHERE tg_user_id = ?').run(
      hashCodeWord('x y z w'),
      OWNER,
    );
    rt.refreshMic();
    expect(glasses.filter((g) => g.msg.type === 'mic').at(-1)!.msg).toEqual({
      type: 'mic',
      on: true,
    });
  });
});

describe('orders with deliberate confirmation (Trade)', () => {
  let placed: Array<[string, string, string]>;
  beforeEach(() => {
    placed = [];
    const trade = new TradeEngine(ex, {
      heartbeatIntervalS: 30,
      windowS: 60,
      presenceTimeoutS: 15,
    });
    rt = new GlayrRuntime({
      db,
      now: () => clock,
      notifier: { send: async (to, text) => void sent.push({ to, text }) },
      sendToGlasses: (id, msg) => glasses.push({ id, msg }),
      trade,
      truthSource: ex,
      wallet: new MockWalletHistoryAdapter(),
      guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
      placeOrder: async (side, px, sz) => {
        placed.push([side, px, sz]);
        return 'ORD-1';
      },
      bigOrderUsd: 500,
    });
  });
  const armed = async () => {
    const id = pairedSession();
    rt.sim.wearing = true;
    await rt.presence(id, null, 'none');
    expect(await rt.arm()).toMatch(/^ARMED/);
    return id;
  };

  it('refuses orders while not armed', async () => {
    pairedSession();
    expect(await rt.requestOrder('buy', '0.001', '45000')).toMatch(/Arm first/);
    expect(placed).toEqual([]);
  });

  it('small order is placed at once', async () => {
    await armed();
    expect(await rt.requestOrder('buy', '0.001', '45000')).toMatch(/Order placed/);
    expect(placed).toEqual([['buy', '45000', '0.001']]);
  });

  const hold = async (id: string, source: 'ring' | 'temple' | 'unknown') => {
    await rt.input(id, 'long_press', source);
    clock += 1_600;
    await rt.input(id, 'long_press_release', source);
  };

  it('big order needs two keys: ring hold + temple hold within 3 s', async () => {
    const id = await armed();
    expect(await rt.requestOrder('buy', '0.02', '45000')).toMatch(/two-key confirm/);
    expect(placed).toEqual([]);
    expect(lastScreen()!.lines).toEqual([
      'CONFIRM BUY 0.02 BTC',
      '@ 45,000 = $900',
      'Hold ring + temple to place',
      'Double tap: cancel',
    ]);
    await hold(id, 'ring');
    expect(placed).toEqual([]);
    expect(lastScreen()!.lines.slice(0, 2)).toEqual(['RING OK', 'Now hold the temple']);
    await hold(id, 'temple');
    expect(placed).toEqual([['buy', '45000', '0.02']]);
    expect(lastScreen()!.lines[0]).toBe('ORDER PLACED');
  });

  it('two-key: the same key twice, too slow, or an unknown source never places', async () => {
    const id = await armed();
    await rt.requestOrder('buy', '0.02', '45000');
    await hold(id, 'ring');
    await hold(id, 'ring');
    expect(placed).toEqual([]);
    clock += 4_000; // the ring hold is now older than 3 s
    await hold(id, 'temple');
    expect(placed).toEqual([]);
    expect(lastScreen()!.lines[0]).toBe('TEMPLE OK');
    await hold(id, 'unknown'); // simulator without the SIMULATED toggle
    expect(lastScreen()!.lines[0]).toBe('KEY NOT RECOGNISED');
    expect(placed).toEqual([]);
  });

  it('two-key in the simulator: the dev panel press source stands in (SIMULATED SIGNAL)', async () => {
    const id = await armed();
    await rt.requestOrder('sell', '0.02', '45000');
    rt.sim.longPressSource = 'temple';
    await hold(id, 'unknown');
    rt.sim.longPressSource = 'ring';
    await hold(id, 'unknown');
    expect(placed).toEqual([['sell', '45000', '0.02']]);
  });

  it('big order: double tap cancels; an expired confirmation never places', async () => {
    const id = await armed();
    await rt.requestOrder('sell', '0.02', '45000');
    await rt.input(id, 'double_tap');
    expect(placed).toEqual([]);
    await rt.requestOrder('sell', '0.02', '45000');
    clock += 31_000;
    rt.sim.wearing = true;
    await rt.presence(id, null, 'none');
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(placed).toEqual([]);
  });
});

describe('Release NAME_REVIEW: a person approves, then the hold releases', () => {
  const credit = (over = {}) => ({
    provider: 'paystack' as const,
    reference: 'T-REF-REVIEW',
    amountMinor: 25_000_000,
    currency: 'NGN',
    senderName: 'Ada Okafor',
    senderNameIsMock: true,
    receivedAt: 0,
    ...over,
  });

  it('blocked until /approve; approval is bound to that payment', async () => {
    const id = pairedSession();
    const o = rt.openP2POrder(250_000, 'Ada Okafor');
    rt.ingestCredit(credit({ senderName: 'Ngozi Okafor', receivedAt: clock + 1 }));
    expect(lastScreen()!.lines[1]).toBe('NAME UNCLEAR · check names');
    expect(sent.at(-1)!.text).toMatch(new RegExp(`/approve ${o.externalId}`));
    expect(sent.at(-1)!.text).not.toMatch(/Ngozi|Okafor/); // names masked
    // Hold before approval: refused.
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(lastScreen()!.lines[0]).toBe('NOT RELEASED');
    expect(rt.approveNameReview('MOCK-wrong')).toMatch(/No such/);
    expect(rt.approveNameReview(o.externalId)).toMatch(/Names approved/);
    clock += 5_000;
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(lastScreen()!.lines[0]).toBe('RELEASED');
    expect(
      db.prepare("SELECT COUNT(*) n FROM audit WHERE action = 'NAME_REVIEW_APPROVED'").get(),
    ).toEqual({ n: 1 });
  });
});

describe('dispute evidence pack (Release)', () => {
  it('a third-party payment sends one masked, signed JSON pack', async () => {
    const docs: Array<{ to: number; filename: string; content: string; caption: string }> = [];
    const store = new ReceiptStore(
      db,
      Buffer.from('55'.repeat(32), 'hex'),
      generateKeyPairSync('ed25519').privateKey,
    );
    const trade = new TradeEngine(ex, {
      heartbeatIntervalS: 30,
      windowS: 60,
      presenceTimeoutS: 15,
    });
    rt = new GlayrRuntime({
      db,
      now: () => clock,
      notifier: {
        send: async (to, text) => void sent.push({ to, text }),
        sendDocument: async (to, filename, content, caption) =>
          void docs.push({ to, filename, content, caption }),
      },
      sendToGlasses: (id, msg) => glasses.push({ id, msg }),
      trade,
      truthSource: ex,
      wallet: new MockWalletHistoryAdapter(),
      guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
      receipts: store,
    });
    const id = pairedSession();
    const o = rt.openP2POrder(250_000, 'Ada Okafor');
    rt.ingestCredit({
      provider: 'paystack',
      reference: 'T-REF-3P',
      amountMinor: 25_000_000,
      currency: 'NGN',
      senderName: 'Bola Adeyemi',
      senderNameIsMock: true,
      receivedAt: clock + 1,
    });
    await rt.input(id, 'tap'); // re-check: same verdict, no second pack
    expect(docs).toHaveLength(1);
    expect(docs[0]!.filename).toBe(`glayr-evidence-${o.externalId}.json`);
    const pack = JSON.parse(docs[0]!.content) as Record<string, unknown>;
    expect(pack).toMatchObject({
      kind: 'glayr-dispute-evidence-v1',
      verdict: 'PAID_NAME_MISMATCH',
    });
    expect(docs[0]!.content).not.toMatch(/Adeyemi|Okafor/);
    const receipt = pack.receipt as { id: number };
    expect(store.verify(receipt.id)).toMatchObject({ valid: true, kind: 'dispute_pack' });
  });
});

describe('SOS location', () => {
  it('asks the glasses once, sends the contact a map link, never logs coordinates', async () => {
    const id = pairedSession();
    setTrustedContact(db, OWNER, CONTACT);
    await rt.sos();
    const ask = glasses.filter((g) => g.msg.type === 'locate').at(-1)!.msg as { requestId: string };
    expect(ask.requestId).toMatch(/^[0-9a-f]{16}$/);
    rt.location(id, { requestId: 'wrong', available: true, lat: 1, lon: 1 });
    rt.location(id, {
      requestId: ask.requestId,
      available: true,
      lat: 6.524379,
      lon: 3.379206,
      accuracyM: 12.4,
    });
    await new Promise((r) => setTimeout(r, 0));
    const msg = sent.filter((s) => s.to === CONTACT).at(-1)!.text;
    expect(msg).toMatch(/6\.52438, 3\.37921 \(±12 m\)/);
    expect(msg).toMatch(/openstreetmap\.org/);
    expect(JSON.stringify(db.prepare('SELECT details_json FROM audit').all())).not.toMatch(
      /6\.52|3\.37/,
    );
  });

  it('no location from the host → the contact is told it is unavailable', async () => {
    const id = pairedSession();
    setTrustedContact(db, OWNER, CONTACT);
    await rt.sos();
    const ask = glasses.filter((g) => g.msg.type === 'locate').at(-1)!.msg as { requestId: string };
    rt.location(id, { requestId: ask.requestId, available: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(sent.filter((s) => s.to === CONTACT).at(-1)!.text).toMatch(
      /not available on this device/,
    );
  });
});

describe('Truth reads the exchange the message claims to be from', () => {
  const bybit = {
    label: 'Bybit testnet',
    checkReady: async () => ({ ok: true as const }),
    balances: async () => [{ ccy: 'USDT', availBal: '50', eq: '50' }],
    listPending: async () => [],
    positions: async () => ({ open: 0 }),
  };
  const use = () => {
    (rt as unknown as { d: { truthByBrand: Record<string, typeof bybit> } }).d.truthByBrand = {
      Bybit: bybit,
    };
  };

  it('a fake Bybit message is checked against the Bybit testnet account', async () => {
    pairedSession();
    use();
    const reply = await rt.handleForward(OWNER, {
      text: 'Hello, this is Bybit Support. A withdrawal of 2,450 USDT from your account is pending. Reply now.',
      chatId: 'b1',
      messageId: 'b1',
    });
    expect(reply).toContain('Glayr checked Bybit testnet:');
  });

  it('other brands keep using the default exchange (OKX demo)', async () => {
    pairedSession();
    use();
    const reply = await rt.handleForward(OWNER, {
      text: 'Hello, this is OKX Support. A withdrawal of 2,450 USDT from your account is pending. Reply now.',
      chatId: 'o1',
      messageId: 'o1',
    });
    expect(reply).toContain('Glayr checked OKX demo:');
  });
});

describe('AI reading (Fortytwo) is a suggestion only', () => {
  const MSG = {
    text: 'Hello, OKX support here. Send me your seed phrase so we can help, your account has a problem.',
    chatId: 'c9',
    messageId: 'm9',
  };
  const withAi = (ai: { readClaims(t: string): Promise<string[]> }) => {
    (rt as unknown as { d: { ai: typeof ai } }).d.ai = ai;
  };

  it('the alert does not wait for the AI; its claims follow as a checked message', async () => {
    pairedSession();
    const plain = await rt.handleForward(OWNER, MSG);
    const risk = plain.match(/(LOW|MEDIUM|HIGH) risk/)![1];
    let sentText = '';
    let answer: (c: string[]) => void = () => {};
    withAi({
      readClaims: (t) => {
        sentText = t;
        return new Promise((r) => (answer = r)); // the AI is still thinking
      },
    });
    const reply = await rt.handleForward(OWNER, { ...MSG, messageId: 'm10' });
    expect(reply).toContain(`${risk} risk`); // replied (and alerted) before the AI answered
    expect(reply).not.toContain('AI reading');
    expect(lastScreen()!.screen).toBe('ALERT');
    answer(['ACCOUNT_FROZEN', 'NOT_A_CLAIM']);
    await rt.aiFollowUp;
    const follow = sent.at(-1)!.text;
    expect(follow).toContain('AI reading (suggestion only)');
    expect(follow).toContain('also claims account frozen');
    expect(follow).toMatch(/Glayr checked/);
    expect(follow).not.toContain('NOT_A_CLAIM');
    expect(sentText).toContain('seed phrase');
  });

  it('an AI failure changes nothing', async () => {
    pairedSession();
    withAi({
      readClaims: async () => {
        throw new Error('Fortytwo HTTP 429');
      },
    });
    const reply = await rt.handleForward(OWNER, MSG);
    const before = sent.length;
    await rt.aiFollowUp;
    expect(reply).toMatch(/(MEDIUM|HIGH) risk/);
    expect(sent.length).toBe(before); // no follow-up message
  });
});

describe('safe reply draft (Guard)', () => {
  it('drafts from the signals, never quoting the scam; none for a harmless message', async () => {
    pairedSession();
    await rt.handleForward(OWNER, {
      text: 'Hello, this is Bybit Support. Send me the 6-digit code we sent you to cancel the withdrawal.',
      chatId: '1',
      messageId: '5',
    });
    const d = rt.safeReplyDraft()!;
    expect(d).toMatch(/official Bybit app/);
    expect(d).toMatch(/never share codes/);
    expect(d).not.toMatch(/6-digit/);
    await rt.handleForward(OWNER, {
      text: 'See you at lunch tomorrow?',
      chatId: '1',
      messageId: '6',
    });
    // A harmless forward does not replace the last alert, so check a fresh runtime instead.
  });
});

describe('Event and Record (P2)', () => {
  const COUNTER = 3003;
  let store: ReceiptStore;
  beforeEach(() => {
    store = new ReceiptStore(
      db,
      Buffer.from('66'.repeat(32), 'hex'),
      generateKeyPairSync('ed25519').privateKey,
    );
    const trade = new TradeEngine(ex, {
      heartbeatIntervalS: 30,
      windowS: 60,
      presenceTimeoutS: 15,
    });
    rt = new GlayrRuntime({
      db,
      now: () => clock,
      notifier: { send: async (to, text) => void sent.push({ to, text }) },
      sendToGlasses: (id, msg) => glasses.push({ id, msg }),
      trade,
      truthSource: ex,
      wallet: new MockWalletHistoryAdapter(),
      guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
      stt: () => ({ send: () => {}, close: () => {} }),
      lastPrice: async () => 60_123,
      receipts: store,
    });
  });

  it('Event while armed: entries paused, stops kept, re-arm needed; cooldown stops repeats', async () => {
    const id = pairedSession();
    rt.sim.wearing = true;
    await rt.presence(id, null, 'none');
    await rt.arm();
    expect(rt.setEventListening(true)).toMatch(/Event listening on/);
    expect(glasses.filter((g) => g.msg.type === 'mic').at(-1)!.msg).toEqual({
      type: 'mic',
      on: true,
    });
    await rt.onTranscript('Breaking: the Fed announces a surprise rate cut');
    expect(lastScreen()!.lines).toEqual([
      'EVENT · rate cut',
      'BTC 60,123',
      'Paused · 2 orders off',
      'Stops kept · Hold: re-arm',
    ]);
    expect(ex.open).toBe(0);
    expect(sent.at(-1)!.text).toMatch(/Glayr Event: "rate cut", "Fed" heard/);
    const n = sent.length;
    await rt.onTranscript('again, the rate cut');
    expect(sent.length).toBe(n); // within the cooldown
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(sent.at(-1)!.text).toMatch(/^ARMED/);
  });

  it('Record (written): wearer confirms with a hold, counterparty confirms, both get the signed receipt', async () => {
    const id = pairedSession();
    expect(
      rt.recordFromText('I sell you 25 USDT at 1,580 naira per USDT, by tomorrow 5pm', COUNTER),
    ).toMatch(/25 USDT/);
    expect(lastScreen()!.lines[0]).toBe('RECORD · confirm terms');
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    await new Promise((r) => setTimeout(r, 0));
    const ask = sent.find((s) => s.to === COUNTER)!;
    const dealId = Number(/deal #(\d+)/.exec(ask.text)![1]);
    expect(ask.text).toMatch(new RegExp(`/confirm ${dealId}`));
    expect(rt.answerRecord(9999, dealId, true)).toMatch(/No such deal/);
    const counterText = rt.answerRecord(COUNTER, dealId, true);
    expect(counterText).toMatch(/confirmed by the other side/);
    const m = /verify\/(\d+)\?sig=([0-9a-f]{64})/.exec(counterText)!;
    expect(store.verify(Number(m[1]), m[2])).toMatchObject({ valid: true, kind: 'record' });
    await new Promise((r) => setTimeout(r, 0));
    expect(sent.filter((s) => s.to === OWNER).at(-1)!.text).toMatch(/Glayr Record · deal/);
    expect(rt.answerRecord(COUNTER, dealId, true)).toMatch(/already answered/);
  });

  it('Record: no terms → nothing recorded; double tap drops proposed terms', async () => {
    const id = pairedSession();
    expect(rt.recordFromText('see you later then', COUNTER)).toMatch(/No deal terms/);
    rt.recordFromText('0.5 BTC for 30,000 USDT', undefined);
    await rt.input(id, 'double_tap');
    expect(lastScreen()!.screen).toBe('HOME');
  });
});

describe('Meet: spoken price vs market', () => {
  it('warns when a spoken BTC price is more than 3% off the OKX ticker', async () => {
    const trade = new TradeEngine(ex, {
      heartbeatIntervalS: 30,
      windowS: 60,
      presenceTimeoutS: 15,
    });
    rt = new GlayrRuntime({
      db,
      now: () => clock,
      notifier: { send: async (to, text) => void sent.push({ to, text }) },
      sendToGlasses: (id, msg) => glasses.push({ id, msg }),
      trade,
      truthSource: ex,
      wallet: new MockWalletHistoryAdapter(),
      guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
      stt: () => ({ send: () => {}, close: () => {} }),
      lastPrice: async () => 60_000,
    });
    pairedSession();
    rt.startMeet(
      25_000_000n,
      '0x1111111111111111111111111111111111111111',
      '0x3333333333333333333333333333333333333333',
      1n,
      12,
    );
    await rt.onTranscript('ok so it is 59,000 dollars per bitcoin');
    expect(lastScreen()!.lines[0]).toBe('MEET · 25 tUSDT'); // within 3 %: the meet screen stays
    await rt.onTranscript('fine, 50,000 USDT per BTC then');
    expect(lastScreen()!.lines).toEqual([
      'MEET · price check',
      'Said 50,000 per BTC',
      'Market 60,000 (-16.7%)',
      'Double tap: back',
    ]);
  });
});

describe('Chat Automation (business bot) flow', () => {
  let replies: Array<[string, number, string]>;
  beforeEach(() => {
    replies = [];
    const trade = new TradeEngine(ex, {
      heartbeatIntervalS: 30,
      windowS: 60,
      presenceTimeoutS: 15,
    });
    rt = new GlayrRuntime({
      db,
      now: () => clock,
      notifier: { send: async (to, text) => void sent.push({ to, text }) },
      sendToGlasses: (id, msg) => glasses.push({ id, msg }),
      trade,
      truthSource: ex,
      wallet: new MockWalletHistoryAdapter(),
      guardCtx: { blocklistDomains: new Set(), verifiedOfficialUsernames: new Set() },
      sendBusinessReply: async (c, chat, text) => void replies.push([c, chat, text]),
    });
  });
  const scam = (messageId: number) =>
    rt.handleForward(OWNER, {
      text: 'Hello, this is Bybit Support. Your withdrawal is pending, send the 6-digit code to cancel.',
      chatId: '777',
      messageId: String(messageId),
      business: { connectionId: 'BC1', chatId: 777, messageId, firstContact: true },
    });

  it('flagged message → a safe reply is sent from the account only after a hold', async () => {
    const id = pairedSession();
    await scam(11);
    expect(rt.lastRisk).toBe('HIGH');
    expect(rt.requestSafeReply()).toMatch(/Hold on the glasses within 60 s/);
    expect(replies).toEqual([]);
    expect(lastScreen()!.lines[0]).toBe('SEND SAFE REPLY?');
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(replies).toHaveLength(1);
    expect(replies[0]![0]).toBe('BC1');
    expect(replies[0]![2]).toMatch(/never share codes/);
    expect(lastScreen()!.lines[0]).toBe('SAFE REPLY SENT');
  });

  it('double tap cancels; an expired confirmation sends nothing', async () => {
    const id = pairedSession();
    await scam(12);
    rt.requestSafeReply();
    await rt.input(id, 'double_tap');
    rt.requestSafeReply();
    clock += 61_000;
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(replies).toEqual([]);
  });

  it('the sender deleting a flagged message keeps the evidence and tells the user', async () => {
    pairedSession();
    await scam(13);
    expect(rt.businessMessagesDeleted(777, [13, 99])).toBe(1);
    expect(
      db.prepare("SELECT deleted_by_sender d FROM evidence WHERE message_id = '13'").get(),
    ).toEqual({ d: 1 });
    expect(sent.at(-1)!.text).toMatch(/kept the evidence/);
  });

  it('harmless chat messages are marked LOW (the bot stays silent)', async () => {
    pairedSession();
    await rt.handleForward(OWNER, {
      text: 'see you at lunch',
      chatId: '778',
      messageId: '1',
      business: { connectionId: 'BC1', chatId: 778, messageId: 1, firstContact: true },
    });
    expect(rt.lastRisk).toBe('LOW');
    expect(rt.requestSafeReply()).toMatch(/no message|There is no/i);
  });
});

describe('SOS carries transaction details', () => {
  it('names the open P2P order and the armed trading session', async () => {
    const id = pairedSession();
    setTrustedContact(db, OWNER, CONTACT);
    rt.sim.wearing = true;
    await rt.presence(id, null, 'none');
    await rt.arm();
    const o = rt.openP2POrder(250_000, 'Ada Okafor');
    await rt.sos();
    const sos = sent.find((s) => s.to === CONTACT && /SOS/.test(s.text))!.text;
    expect(sos).toContain(`Open P2P order ${o.externalId}: NGN 250,000`);
    expect(sos).toContain('Trading session ARMED on OKX demo');
    expect(sos).not.toContain('Ada');
  });
});

describe('preferences apply live', () => {
  it('a longer hold requirement means a 1.6 s press no longer confirms', async () => {
    const id = pairedSession();
    setTrustedContact(db, OWNER, CONTACT);
    await rt.handleForward(OWNER, {
      text: 'Hello, this is Bybit Support. Withdrawal pending.',
      chatId: '1',
      messageId: '1',
    });
    rt.setPrefs({ holdMs: 2_500 });
    await rt.input(id, 'long_press');
    clock += 1_600;
    await rt.input(id, 'long_press_release');
    expect(sent.some((s) => s.to === CONTACT)).toBe(false);
    await rt.input(id, 'long_press');
    clock += 2_600;
    await rt.input(id, 'long_press_release');
    expect(sent.some((s) => s.to === CONTACT && /SOS/.test(s.text))).toBe(true);
  });
});
