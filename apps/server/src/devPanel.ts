/**
 * Dev panel (development only, served on 127.0.0.1). The simulator emits no device status, speaker role or
 * long-press source, so these toggles stand in for them. Every one is labelled SIMULATED SIGNAL (CLAUDE.md §1.5).
 */
export function devPanelHtml(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Glayr dev panel</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f6f4; --fg:#1d1d1b; --card:#fff; --line:#d9d9d4; --accent:#1f6f43; --warn:#a33a1f; }
  @media (prefers-color-scheme: dark) { :root { --bg:#161615; --fg:#ececea; --card:#20201e; --line:#3a3a37; --accent:#5fc58b; --warn:#f08a6b; } }
  body { margin:0; background:var(--bg); color:var(--fg); font:15px/1.45 system-ui, sans-serif; }
  main { max-width:560px; margin:0 auto; padding:24px 16px; }
  h1 { font-size:20px; margin:0 0 4px; } p.sub { margin:0 0 20px; opacity:.75; }
  section { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px 16px; margin-bottom:14px; }
  .tag { display:inline-block; font:600 11px/1 ui-monospace, monospace; letter-spacing:.04em; padding:4px 6px; border-radius:4px; border:1px solid var(--warn); color:var(--warn); margin-left:6px; vertical-align:middle; }
  .tag.mock { border-color:var(--accent); color:var(--accent); }
  h2 { font-size:15px; margin:0 0 10px; }
  .row { display:flex; gap:8px; flex-wrap:wrap; }
  button { font:inherit; padding:8px 12px; border-radius:8px; border:1px solid var(--line); background:transparent; color:inherit; cursor:pointer; }
  button[aria-pressed="true"] { background:var(--fg); color:var(--bg); border-color:var(--fg); }
  pre { margin:0; white-space:pre-wrap; font:13px/1.4 ui-monospace, monospace; }
  #out { min-height:1.4em; }
</style></head>
<body><main>
<h1>Glayr dev panel</h1>
<p class="sub">Local only. Stands in for signals the Even Hub simulator does not emit.</p>

<section><h2>Glasses worn <span class="tag">SIMULATED SIGNAL</span></h2>
<div class="row" data-key="wearing">
  <button data-v="true">On</button><button data-v="false">Off</button><button data-v="null">No signal</button>
</div></section>

<section><h2>Speaker <span class="tag">SIMULATED SIGNAL</span></h2>
<div class="row" data-key="speaker">
  <button data-v="self">Wearer</button><button data-v="other">Other person</button><button data-v="unknown">Unknown</button>
</div></section>

<section><h2>Long-press source <span class="tag">SIMULATED SIGNAL</span></h2>
<div class="row" data-key="longPressSource">
  <button data-v="ring">Ring</button><button data-v="temple">Temple</button><button data-v="unknown">Unknown</button>
</div></section>

<section><h2>Demo actions</h2>
<div class="row">
  <button id="orders">Place 2 OKX demo orders</button>
  <button id="p2p">Open P2P order ₦250,000 <span class="tag mock">MOCK</span></button>
</div></section>

<section><h2>Glasses screen now</h2><pre id="screen"></pre><pre id="out"></pre></section>
</main>
<script>
const out = document.getElementById('out');
async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  return r.json();
}
async function refresh() {
  const s = await (await fetch('/dev/state')).json();
  for (const row of document.querySelectorAll('[data-key]')) {
    const v = String(s.sim[row.dataset.key]);
    for (const b of row.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === v));
  }
  document.getElementById('screen').textContent = '[' + s.screen.screen + (s.screen.mock ? ' · MOCK' : '') + ']\\n' + s.screen.lines.join('\\n');
}
for (const row of document.querySelectorAll('[data-key]')) {
  row.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const raw = b.dataset.v; const v = raw === 'true' ? true : raw === 'false' ? false : raw === 'null' ? null : raw;
    await post('/dev/state', { [row.dataset.key]: v }); refresh();
  });
}
document.getElementById('orders').onclick = async () => { out.textContent = 'Placing…'; out.textContent = (await post('/dev/okx/demo-orders')).result; };
document.getElementById('p2p').onclick = async () => { const r = await post('/dev/p2p/order', { amount: 250000, buyer: 'Ada Okafor' }); out.textContent = 'Order ' + r.order + ' (MOCK)'; refresh(); };
refresh(); setInterval(refresh, 1000);
</script></body></html>`;
}
