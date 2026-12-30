'use client';
import { useEffect, useRef } from 'react';

/** Behind the entry pages on wide screens. Without WebGL the ground stays plain. */
export function Tapes() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Hidden on phones by CSS, so nothing is loaded for it there either.
    if (!host.current?.clientWidth) return;
    let stop: (() => void) | null = null;
    let left = false;
    void import('./tapes-scene.ts').then(({ createTapes }) => {
      if (!left && host.current) stop = createTapes(host.current);
    });
    return () => {
      left = true;
      stop?.();
    };
  }, []);
  return <div ref={host} aria-hidden className="absolute inset-0" />;
}
