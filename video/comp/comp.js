// Deterministic timeline: window.__seek(t) draws the exact frame for time t (seconds).
const SCENES = ['hook', 'what', 'setup', 'trade', 'guard', 'pay', 'meet', 'voice', 'proof', 'close'];
const PAD = 0.55;
const START = 0.35;
let TL = []; // {id, start, dur, el, vo}
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ── glasses ──
const LENS = [
  { x: 34, y: 44, w: 250, h: 154 },
  { x: 316, y: 44, w: 250, h: 154 },
];
function glassesSVG() {
  const lens = LENS.map(
    (l) =>
      `<rect class="lf" x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" rx="64"/><rect class="fr" x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" rx="64"/>`,
  ).join('');
  return `<svg viewBox="0 0 600 236"><path class="fr" d="M34 92 C 22 88, 12 84, 2 86"/><path class="fr" d="M566 92 C 578 88, 588 84, 598 86"/>${lens}<path class="fr" d="M284 96 C 292 80, 308 80, 316 96"/><rect x="4" y="80" width="22" height="12" rx="6" fill="#dfeadc"/><rect x="574" y="80" width="22" height="12" rx="6" fill="#dfeadc"/></svg>`;
}
const HUDTEXT = {
  what: '! Fake Bybit support\nNo withdrawal pending\nTap: block · Hold: SOS',
  pair: 'GLAYR · Pair glasses\nCode: 061 437\nEnter it in the Glayr bot',
  close: 'Verified.\nOne line of truth.',
};
const PAYSEQ = [
  [0, 'hud-demo-release-no-money'],
  [6.3, 'hud-release-paid'],
  [10.6, 'hud-demo-release-done'],
  [13.2, 'hud-release-name-mismatch'],
  [15.4, 'hud-demo-release-reused-ref'],
];
function buildGlasses() {
  document.querySelectorAll('[data-gl]').forEach((g) => {
    const kind = g.dataset.gl;
    g.innerHTML = glassesSVG();
    // Real devices draw on one display seen by both eyes; we show it in the right lens and dim it in the left.
    LENS.forEach((l, i) => {
      const d = document.createElement('div');
      d.className = 'lens';
      Object.assign(d.style, {
        left: `${((l.x + 3) / 600) * 100}%`,
        top: `${((l.y + 3) / 236) * 100}%`,
        width: `${((l.w - 6) / 600) * 100}%`,
        height: `${((l.h - 6) / 236) * 100}%`,
        opacity: i === 0 ? '0.35' : '1',
      });
      if (kind === 'trade' || kind === 'guard') {
        const v = document.createElement('video');
        v.src = `clips/sim-${kind}.mp4`;
        v.muted = true;
        v.preload = 'auto';
        v.dataset.lensvideo = kind;
        d.appendChild(v);
      } else if (kind === 'pay' || kind === 'meet') {
        const img = document.createElement('img');
        img.className = 'hud';
        img.src = kind === 'meet' ? '../assets/hud-meet-final.png' : `../assets/${PAYSEQ[0][1]}.png`;
        img.dataset.lensimg = kind;
        d.appendChild(img);
      } else {
        const t = document.createElement('div');
        t.className = 'hudtxt';
        t.dataset.hud = kind;
        t.style.fontSize = `${g.offsetWidth * 0.0235}px`;
        d.appendChild(t);
      }
      const s = document.createElement('div');
      s.className = 'scan';
      d.appendChild(s);
      g.appendChild(d);
    });
  });
}

// ── subtitles: split each scene's voice-over into sentences, timed by length ──
function subtitleAt(sc, lt) {
  const parts = sc.vo.match(/[^.?!:]+[.?!:]+|[^.?!:]+$/g) || [sc.vo];
  const total = parts.reduce((a, p) => a + p.length, 0);
  let acc = 0;
  for (const p of parts) {
    const d = (p.length / total) * sc.voDur;
    if (lt < acc + d) return p.trim();
    acc += d;
  }
  return lt < sc.voDur + 0.3 ? parts[parts.length - 1].trim() : '';
}

window.__setup = function (durs, script) {
  let t = START;
  TL = SCENES.map((id) => {
    const vo = script.find((s) => s.id === id).vo;
    const sc = { id, start: t, voDur: durs[id], dur: durs[id] + PAD, el: document.getElementById(`s-${id}`), vo };
    t += sc.dur;
    return sc;
  });
  buildGlasses();
  const w = document.getElementById('wave');
  for (let i = 0; i < 44; i++) {
    const b = document.createElement('i');
    Object.assign(b.style, { display: 'block', width: '10px', borderRadius: '6px', background: '#3cff7a', opacity: '.75' });
    w.appendChild(b);
  }
  const tx = window.__tx;
  document.getElementById('txbox').dataset.full = [
    `hash   ${tx.hash.slice(0, 26)}…${tx.hash.slice(-8)}`,
    `block  ${tx.block.toLocaleString('en-US')}   ${tx.time.replace('T', ' ').slice(0, 19)} UTC`,
    `from   ${tx.from.slice(0, 10)}…${tx.from.slice(-6)}  (agreed payer)`,
    `to     ${tx.to.slice(0, 10)}…${tx.to.slice(-6)}  (Maris)`,
    `token  tUSDT ${tx.token.slice(0, 10)}…${tx.token.slice(-6)}`,
    `value  ${tx.amount} tUSDT     confirmations ${tx.confirmations.toLocaleString('en-US')}`,
  ].join('\n');
  return { total: t + 0.3, scenes: TL.map((s) => ({ id: s.id, start: s.start, dur: s.dur })) };
};

function setVideo(v, time) {
  return new Promise((res) => {
    const target = clamp(time, 0, (v.duration || 999) - 0.05);
    if (Math.abs(v.currentTime - target) < 0.004) return res();
    const done = () => {
      v.removeEventListener('seeked', done);
      res();
    };
    v.addEventListener('seeked', done);
    v.currentTime = target;
    setTimeout(done, 400);
  });
}

window.__seek = async function (T) {
  const waits = [];
  // background drift
  const a = [document.getElementById('a1'), document.getElementById('a2'), document.getElementById('a3')];
  a[0].style.transform = `translate(${-300 + Math.sin(T / 9) * 220}px, ${-400 + Math.cos(T / 11) * 160}px)`;
  a[1].style.transform = `translate(${1000 + Math.cos(T / 10) * 260}px, ${200 + Math.sin(T / 8) * 180}px)`;
  a[2].style.transform = `translate(${400 + Math.sin(T / 13) * 300}px, ${600 + Math.cos(T / 9) * 120}px)`;
  let subtitle = '';
  for (const sc of TL) {
    const lt = T - sc.start;
    const on = lt >= -0.01 && lt < sc.dur + 0.35;
    if (!on) {
      sc.el.style.visibility = 'hidden';
      continue;
    }
    // scene crossfade
    const fin = ease(lt / 0.45);
    const fout = ease((sc.dur + 0.35 - lt) / 0.4);
    sc.el.style.visibility = 'visible';
    sc.el.style.opacity = String(Math.min(fin, fout));
    sc.el.style.transform = `scale(${1 + (1 - fin) * 0.015})`;
    if (lt >= 0 && lt < sc.voDur + 0.3) subtitle = subtitleAt(sc, lt);
    // element entrances
    sc.el.querySelectorAll('[data-in]').forEach((e) => {
      const tin = parseFloat(e.dataset.in);
      const tout = e.dataset.out ? parseFloat(e.dataset.out) : Infinity;
      let p = ease((lt - tin) / 0.55);
      if (lt > tout) p = Math.min(p, 1 - ease((lt - tout) / 0.3));
      const glitch = e.hasAttribute('data-glitch') && lt - tin > 0 && lt - tin < 0.35 ? (Math.sin(lt * 90) * 9) : 0;
      e.style.opacity = String(p);
      const base = e.style.transform.includes('translateX(-50%)') ? 'translateX(-50%) ' : '';
      e.style.transform = `${base}translate(${glitch}px, ${(1 - p) * 26}px)`;
      if (e.hasAttribute('data-glitch') && lt > 7.4 + 0.1) e.style.filter = 'grayscale(.6) brightness(.8)';
      else e.style.filter = '';
    });
    sc.el.querySelectorAll('[data-count]').forEach((e) => {
      const p = ease((lt - parseFloat(e.dataset.from)) / parseFloat(e.dataset.dur));
      e.textContent = (parseFloat(e.dataset.count) * p).toFixed(parseInt(e.dataset.fix));
    });
    sc.el.querySelectorAll('[data-hud]').forEach((e) => {
      const full = HUDTEXT[e.dataset.hud];
      const startAt = e.dataset.hud === 'pair' ? 3.2 : 0.8;
      const n = Math.floor(clamp((lt - startAt) * 26, 0, full.length));
      e.innerHTML = full.slice(0, n).replace(/&/g, '&amp;').replace(/</g, '&lt;') + (n < full.length && lt > startAt ? '<span style="background:#3cff7a">&nbsp;</span>' : '');
    });
    sc.el.querySelectorAll('[data-lensimg="pay"]').forEach((img) => {
      let src = PAYSEQ[0][1];
      for (const [at, name] of PAYSEQ) if (lt >= at) src = name;
      const want = `../assets/${src}.png`;
      if (!img.src.endsWith(want.slice(2))) img.src = want;
    });
    // live lens videos
    sc.el.querySelectorAll('video[data-lensvideo]').forEach((v) => {
      let vt = lt;
      if (v.dataset.lensvideo === 'guard') {
        vt = lt < 11.5 ? Math.min(0.6 + lt * 0.35, 4.6) : lt < 13.4 ? 5.8 : 17.1 + (lt - 13.4) * 0.4;
      }
      waits.push(setVideo(v, vt));
    });
    const tg = sc.el.querySelector('#v-tg-guard');
    if (tg) waits.push(setVideo(tg, 15 + lt * 0.25));
    if (sc.id === 'meet') {
      const box = document.getElementById('txbox');
      const full = box.dataset.full;
      const n = Math.floor(clamp((lt - 6.8) * 90, 0, full.length));
      box.textContent = full.slice(0, n);
    }
    if (sc.id === 'voice') {
      document.querySelectorAll('#wave i').forEach((b, i) => {
        const talking = (lt > 0.9 && lt < 3.4) || (lt > 3.9 && lt < 7.2);
        const h = talking ? 18 + Math.abs(Math.sin(lt * 7 + i * 0.7) * Math.cos(lt * 3.1 + i * 0.31)) * 100 : 8 + Math.abs(Math.sin(lt * 2 + i)) * 6;
        b.style.height = `${h}px`;
      });
    }
    if (sc.id === 'proof') {
      const img = document.getElementById('verimg');
      const z = 1.35 + ease((lt - 0.5) / 9) * 0.35;
      img.style.transform = `scale(${z})`;
      img.style.transformOrigin = '38% 72%';
    }
  }
  document.getElementById('sub').textContent = T >= TL[9].start ? '' : subtitle;
  document.getElementById('livebadge').style.opacity = T > TL[2].start - 0.2 && T < TL[9].start ? '1' : '0';
  await Promise.all(waits);
};
