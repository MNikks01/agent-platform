import type { ReactNode } from 'react';
import { Brand } from './icons.tsx';
import { Tapes } from './scenes/tapes.tsx';

/** Every page before a workspace is open: one task on the left, the platform's own sign on the right. */
export function EntryLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <main className="flex min-h-dvh flex-col px-6 py-8 sm:px-10">
        <Brand />
        <div className="mx-auto my-auto w-full max-w-md py-12">{children}</div>
      </main>
      <aside className="sticky top-0 hidden h-dvh flex-col bg-rail lg:flex">
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <Tapes />
        </div>
        <p className="max-w-md px-10 pt-7 pb-9 font-display text-2xl leading-snug text-balance font-semibold [font-stretch:112%]">
          Agents do the work. You make the decisions that carry risk.
        </p>
      </aside>
    </div>
  );
}
