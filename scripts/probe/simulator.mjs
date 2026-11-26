// Phase 0 simulator probe driver (CLAUDE.md §11).
// Prereqs: `pnpm --filter @glayr/glasses dev` (port 5191) and
//   `evenhub-simulator http://127.0.0.1:5191/probe.html --automation-port 9898`
// VERIFIED: node_modules/@evenrealities/evenhub-simulator/README.md (v0.9.5) "Automation" table:
//   GET /api/ping, GET /api/screenshot/glasses, GET|DELETE /api/console?since_id=N,
//   POST /api/input {action: up|down|click|double_click|long_press|long_press_release|context_menu}
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const BASE = `http://127.0.0.1:${process.env.SIM_PORT ?? 9898}`;
const OUT = resolve(import.meta.dirname, '../../fixtures/simulator');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function input(action) {
  const r = await fetch(`${BASE}/api/input`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action }),
  });
  return { action, status: r.status, body: await r.text() };
}

await mkdir(OUT, { recursive: true });
console.log('ping:', await (await fetch(`${BASE}/api/ping`)).text());

// Let the page boot and audio accumulate.
await wait(4000);

const inputs = [];
for (const action of ['click', 'double_click', 'up', 'down', 'long_press']) {
  inputs.push(await input(action));
  await wait(action === 'long_press' ? 1600 : 800);
}
inputs.push(await input('long_press_release'));
await wait(3000);

const png = Buffer.from(await (await fetch(`${BASE}/api/screenshot/glasses`)).arrayBuffer());
await writeFile(resolve(OUT, 'probe-glasses.png'), png);

const consoleJson = await (await fetch(`${BASE}/api/console`)).json();
const entries = consoleJson.entries ?? [];

// The SDK logs every bridge event, raw mic PCM included (~5 MB per run). Keep only the
// non-audio envelopes: they are the real wire shapes for input events.
const rawInput = entries
  .filter((e) => e.message.startsWith('[EvenAppBridge]') && !e.message.includes('audio'))
  .map((e) => ({ level: e.level, message: e.message }));
await writeFile(resolve(OUT, 'sdk-raw-input-envelopes.json'), JSON.stringify(rawInput, null, 2));

const probeLines = entries
  .map((e) => String(e.message ?? e.text ?? ''))
  .filter((m) => m.includes('PROBE '))
  .map((m) => JSON.parse(m.slice(m.indexOf('PROBE ') + 6)));
await writeFile(resolve(OUT, 'probe-events.json'), JSON.stringify({ inputs, probeLines }, null, 2));

console.log('inputs:', inputs.map((i) => `${i.action}=${i.status}`).join(' '));
console.log(
  'png bytes:',
  png.length,
  ' console entries:',
  entries.length,
  ' probe lines:',
  probeLines.length,
);
for (const p of probeLines) if (p.kind !== 'audioSummary') console.log(JSON.stringify(p));
console.log(
  'last audioSummary:',
  JSON.stringify(probeLines.filter((p) => p.kind === 'audioSummary').at(-1)),
);
