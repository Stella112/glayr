'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** Adds class "in" once the element scrolls into view (drives the CSS reveal and staged steps). */
export default function Reveal({
  children,
  className = '',
  as: Tag = 'div',
  threshold = 0.25,
}: {
  children: ReactNode;
  className?: string;
  as?: 'div' | 'section';
  threshold?: number;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          el.classList.add('in');
          io.disconnect();
        }
      },
      { threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return (
    <Tag ref={ref as never} className={className}>
      {children}
    </Tag>
  );
}
