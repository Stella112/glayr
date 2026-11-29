#!/usr/bin/env node
/**
 * `pnpm demo [trade] [guard] [release] [watch]` — drives the Even Hub simulator through the demo script
 * (CLAUDE.md §10, docs/DEMO.md). Needs the server (127.0.0.1:8787), the glasses Vite app and the simulator
 * started with `--automation-port 9898`, and paired glasses.
 *
 * Steps that need a person (forwarding a scam DM, paying a Paystack TEST link) print what to do and wait until the
 * glasses react. Screenshots go to docs/screens/demo-*.png. Wear status is the dev panel's SIMULATED SIGNAL.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../..');
// The server's private dev endpoints: local server, or the VPS through an SSH tunnel
// (GLAYR_SERVER=http://127.0.0.1:8788 with `ssh -L 8788:127.0.0.1:8830 …`).
const S = process.env.GLAYR_SERVER ?? 'http://127.0.0.1:8787';
const SIM = `http://127.0.0.1:${process.env.SIM_PORT ?? 9898}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body = {}) =>
  (
    await fetch(S + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  ).json();
const state = async () => (await fetch(`${S}/dev/state`)).json();
const input = (action) =>
  fetch(`${SIM}/api/input`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action }),
  });

async function screen(label = '') {
  const s = (await state()).screen;
  console.log(`   glasses [${s.screen}] ${s.lines.join(' | ')}${label ? `   ← ${label}` : ''}`);
  return s;
}
async function shot(name) {
  const r = await fetch(`${SIM}/api/screenshot/glasses`);
  writeFileSync(
    resolve(ROOT, 'docs/screens', `demo-${name}.png`),
    Buffer.from(await r.arrayBuffer()),
  );
  console.log(`   📸 docs/screens/demo-${name}.png`);
}
async function hold() {
  await input('long_press');
  await wait(1800);
  await input('long_press_release');
}
/** Wait until the glasses show something matching `test`, up to `maxS` seconds. */
async function waitFor(test, maxS, hint) {
  if (hint) console.log(`   ⏳ ${hint}`);
  for (let i = 0; i < maxS; i++) {
    const s = (await state()).screen;
    if (test(s)) return s;
    await wait(1000);
  }
  throw new Error(`timed out after ${maxS} s`);
}
function okxOpenOrders() {
  const r = spawnSync(process.execPath, ['scripts/probe/okx-pending.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  console.log(`   OKX (asked directly): ${(r.stdout || r.stderr).trim().split('\n').at(-1)}`);
}

const steps = {
  async trade() {
    console.log('\n▶ Trade — orders live only while the glasses are worn (OKX demo)');
    await post('/dev/state', { wearing: true });
    console.log('   glasses ON (SIMULATED SIGNAL)');
    await wait(6000);
    console.log(`   ${(await post('/dev/okx/demo-orders')).result}`);
    okxOpenOrders();
    console.log(`   ${(await post('/dev/trade/arm')).result}`);
    await wait(1000);
    await screen();
    await shot('trade-armed');
    await post('/dev/state', { wearing: false });
    console.log('   glasses OFF (SIMULATED SIGNAL)');
    await waitFor((s) => /AWAY/.test(s.lines.join(' ')), 20);
    await screen();
    await shot('trade-away');
    okxOpenOrders();
    await post('/dev/state', { wearing: true });
    console.log('   glasses back ON');
    await waitFor((s) => s.screen === 'AWAY_REPORT', 20);
    await screen('away report');
    await shot('trade-away-report');
    await input('click');
    await post('/dev/trade/disarm');
  },

  async guard() {
    console.log('\n▶ Guard + Truth + SOS — a fake "Bybit Support" DM');
    const s = await waitFor(
      (x) => x.screen === 'ALERT' && /Fake/.test(x.lines[0] ?? ''),
      300,
      'Forward the fake support message to the Glayr bot now (waiting up to 5 min)…',
    );
    console.log(`   glasses [ALERT] ${s.lines.join(' | ')}`);
    await shot('guard-alert');
    await input('click');
    await wait(1500);
    await screen('tap = mark scam');
    await shot('guard-marked');
    await hold();
    await waitFor((x) => x.screen === 'SOS_SENT', 15);
    await screen('hold = SOS to the trusted contact');
    await shot('sos-sent');
    await input('click');
  },

  async release() {
    console.log('\n▶ Release — P2P proof of payment (Paystack TEST, Bybit P2P MOCK)');
    const o = await post('/dev/p2p/order', { amount: 250000, buyer: 'Ada Okafor' });
    console.log(`   order ${o.order} (MOCK)${o.error ? ` · payment link failed: ${o.error}` : ''}`);
    if (o.checkoutUrl) console.log(`   💳 Paystack TEST payment link: ${o.checkoutUrl}`);
    await wait(1500);
    await input('click');
    await wait(2500);
    await screen('fake screenshot: no money arrived');
    await shot('release-no-money');
    const paid = await waitFor(
      (x) => x.screen === 'ORDER' && /PAID/.test(x.lines.join(' ')),
      600,
      'Open the payment link from the bot and pay with the Paystack TEST card (waiting up to 10 min)…',
    );
    console.log(`   glasses [ORDER] ${paid.lines.join(' | ')}`);
    await shot('release-paid');
    if (/name matches/.test(paid.lines.join(' '))) {
      await hold();
      await waitFor((x) => /RELEASED/.test(x.lines.join(' ')), 10);
      await screen('hold = release (MOCK order/finish)');
      await shot('release-done');
      const ref = `GLAYR-${o.order}`;
      await post('/dev/p2p/order', { amount: 250000, buyer: 'Ada Okafor' });
      await wait(1000);
      const r = await post('/dev/paystack/replay', { reference: ref });
      console.log(`   same payment reused on a new order → ${r.verdict}`);
      await wait(1000);
      await screen();
      await shot('release-reused-ref');
    }
  },

  async watch() {
    console.log('\n▶ Watch — refresh the public scam lists');
    console.log(`   ${(await post('/dev/watch/run')).result}`);
    await wait(1000);
    const s = await screen();
    if (s.screen === 'ALERT') await shot('watch');
  },
};

async function main() {
  const want = process.argv.slice(2).filter((a) => a in steps);
  const run = want.length ? want : ['trade', 'guard', 'release', 'watch'];
  try {
    await fetch(`${S}/health`);
  } catch {
    throw new Error(
      `Glayr server not reachable on ${S}: start it with "pnpm --filter @glayr/server dev"`,
    );
  }
  try {
    await fetch(`${SIM}/api/ping`);
  } catch {
    throw new Error(
      `simulator automation port not reachable on ${SIM}: start it with --automation-port 9898`,
    );
  }
  if (!(await state()).owner)
    throw new Error('glasses not paired: send /setup or /pair <code> to the bot first');
  for (const name of run) await steps[name]();
  console.log('\n✓ demo done');
}

main().catch((e) => {
  console.error(`\n✗ ${e.message}`);
  process.exit(1);
});
