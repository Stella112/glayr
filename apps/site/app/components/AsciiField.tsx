'use client';

import { useEffect, useRef } from 'react';

const CHARS = '.:;+=*#%@$&!?/\\|<>^~_-01';

/**
 * A field of flickering characters with a slow, flowing line through it (drawn on a canvas, ~20 fps).
 * Characters near the line are brighter and calmer, so the line reads as a "signal" through noise.
 * Draws once and stops when the user prefers reduced motion.
 */
export default function AsciiField() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cell = 13;
    let cols = 0;
    let rows = 0;
    let grid: string[] = [];
    let raf = 0;
    let last = 0;
    let t = 0;
    let color = 'rgba(22,48,31,0.32)';
    let lineColor = '#16301f';

    const readColors = () => {
      const cs = getComputedStyle(canvas);
      color = cs.getPropertyValue('--ascii').trim() || color;
      lineColor = cs.getPropertyValue('--ink').trim() || lineColor;
    };
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(r.width / (cell * 0.62));
      rows = Math.ceil(r.height / cell);
      grid = Array.from({ length: cols * rows }, () => CHARS[(Math.random() * CHARS.length) | 0]!);
      readColors();
    };
    const curveY = (x: number, w: number, h: number) =>
      h * (0.5 + 0.28 * Math.sin((x / w) * 5.2 + t * 0.9) * Math.cos((x / w) * 1.7 - t * 0.35));

    const draw = () => {
      const r = canvas.getBoundingClientRect();
      const w = r.width;
      const h = r.height;
      ctx.clearRect(0, 0, w, h);
      ctx.font = `${cell - 2}px ui-monospace, "Fragment Mono", monospace`;
      ctx.textBaseline = 'top';
      // flicker a few characters each frame
      for (let i = 0; i < grid.length / 40; i++) {
        grid[(Math.random() * grid.length) | 0] = CHARS[(Math.random() * CHARS.length) | 0]!;
      }
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const px = x * cell * 0.62;
          const py = y * cell;
          // fade toward the left so the text side stays calm
          const fade = Math.min(1, Math.max(0, px / w - 0.02) * 1.6);
          if (fade <= 0.02) continue;
          const d = Math.abs(py - curveY(px, w, h));
          if (d < 18) continue; // a clear channel around the line
          ctx.globalAlpha = fade * (d < 60 ? 0.45 : 1);
          ctx.fillStyle = color;
          ctx.fillText(grid[y * cols + x]!, px, py);
        }
      }
      // the signal line
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let px = w * 0.08; px <= w; px += 4) {
        const py = curveY(px, w, h);
        if (px === w * 0.08) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    };

    const loop = (now: number) => {
      if (now - last > 50) {
        t += 0.05;
        draw();
        last = now;
      }
      raf = requestAnimationFrame(loop);
    };

    resize();
    draw();
    const ro = new ResizeObserver(() => {
      resize();
      draw();
    });
    ro.observe(canvas);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => {
      readColors();
      draw();
    };
    mq.addEventListener('change', onScheme);
    // pause when off screen
    let running = false;
    const io = new IntersectionObserver(([e]) => {
      const want = Boolean(e?.isIntersecting) && !reduced;
      if (want && !running) {
        running = true;
        raf = requestAnimationFrame(loop);
      } else if (!want && running) {
        running = false;
        cancelAnimationFrame(raf);
      }
    });
    io.observe(canvas);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      mq.removeEventListener('change', onScheme);
    };
  }, []);

  return <canvas ref={ref} className="ascii" aria-hidden="true" />;
}
