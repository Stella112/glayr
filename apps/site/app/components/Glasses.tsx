'use client';

import { useEffect, useRef, useState } from 'react';

/** One HUD screen: up to 4 lines of up to 32 characters, like the G2's 576×288 display. */
export type HudScreen = readonly string[];

interface Props {
  /** Screens to show in turn; each one types out, holds, then the next begins. */
  screens: readonly HudScreen[];
  /** Hold each finished screen this long (ms). */
  holdMs?: number;
  /** Start typing only when visible (scroll scenes). */
  startWhenVisible?: boolean;
  /** Loop through the screens forever (hero) or stop on the last one (scenes). */
  loop?: boolean;
  label?: string;
}

const LENS_L = { x: 34, y: 44, w: 250, h: 154 };
const LENS_R = { x: 316, y: 44, w: 250, h: 154 };
const VB = { w: 600, h: 236 };

function lensBox(l: typeof LENS_L) {
  return {
    left: `${((l.x + 14) / VB.w) * 100}%`,
    top: `${((l.y + 22) / VB.h) * 100}%`,
    width: `${((l.w - 28) / VB.w) * 100}%`,
    height: `${((l.h - 40) / VB.h) * 100}%`,
  };
}

export default function Glasses({
  screens,
  holdMs = 2600,
  startWhenVisible = false,
  loop = true,
  label,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(!startWhenVisible);
  const [screen, setScreen] = useState(0);
  const [chars, setChars] = useState(0);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(m.matches);
    const on = () => setReduced(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);

  useEffect(() => {
    if (!startWhenVisible || !ref.current) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setVisible(true);
          io.disconnect();
        }
      },
      { threshold: 0.45 },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [startWhenVisible]);

  const text = (screens[screen] ?? []).join('\n');

  useEffect(() => {
    if (!visible) return;
    if (reduced) {
      setScreen(screens.length - 1);
      setChars(Number.MAX_SAFE_INTEGER);
      return;
    }
    if (chars < text.length) {
      const t = setTimeout(() => setChars((c) => c + 1), text[chars] === '\n' ? 140 : 32);
      return () => clearTimeout(t);
    }
    const last = screen === screens.length - 1;
    if (last && !loop) return;
    const t = setTimeout(() => {
      setScreen((s) => (s + 1) % screens.length);
      setChars(0);
    }, holdMs);
    return () => clearTimeout(t);
  }, [visible, reduced, chars, text, screen, screens.length, holdMs, loop]);

  const shown = text.slice(0, chars);
  const typing = visible && !reduced && chars < text.length;

  return (
    <div className="glasses" ref={ref} style={{ containerType: 'inline-size' }}>
      <svg viewBox={`0 0 ${VB.w} ${VB.h}`} role="img" aria-label={label ?? 'Even G2 smart glasses'}>
        <defs>
          <linearGradient id="glint" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset="0.5" stopColor="#fff" stopOpacity="0.7" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <clipPath id="lensL">
            <rect {...{ x: LENS_L.x, y: LENS_L.y, width: LENS_L.w, height: LENS_L.h }} rx="64" />
          </clipPath>
          <clipPath id="lensR">
            <rect {...{ x: LENS_R.x, y: LENS_R.y, width: LENS_R.w, height: LENS_R.h }} rx="64" />
          </clipPath>
        </defs>
        {/* temples */}
        <path className="frame" d="M34 92 C 22 88, 12 84, 2 86" />
        <path className="frame" d="M566 92 C 578 88, 588 84, 598 86" />
        {/* lenses */}
        {[LENS_L, LENS_R].map((l, i) => (
          <g key={i}>
            <rect className="lens-fill" x={l.x} y={l.y} width={l.w} height={l.h} rx="64" />
            <g clipPath={`url(#${i ? 'lensR' : 'lensL'})`}>
              <rect className="glint" x={l.x - 40} y={l.y - 20} width="90" height={l.h + 60} />
            </g>
            <rect className="frame" x={l.x} y={l.y} width={l.w} height={l.h} rx="64" />
          </g>
        ))}
        {/* bridge */}
        <path className="frame" d="M284 96 C 292 80, 308 80, 316 96" />
        {/* the G2's small pods on the temples */}
        <rect x="4" y="80" width="22" height="12" rx="6" fill="var(--ink)" />
        <rect x="574" y="80" width="22" height="12" rx="6" fill="var(--ink)" />
      </svg>
      {[LENS_L, LENS_R].map((l, i) => (
        <div
          key={i}
          className="hud"
          aria-hidden={i === 0 ? true : undefined}
          aria-live={i === 1 ? 'polite' : undefined}
          style={{ ...lensBox(l), fontSize: '1.95cqw' }}
        >
          {shown}
          {typing && <span className="caret" />}
          <span className="scan" />
        </div>
      ))}
    </div>
  );
}
