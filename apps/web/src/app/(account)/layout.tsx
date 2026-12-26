import type { ReactNode } from 'react';

export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-md px-5 py-16 sm:py-24">
      <p className="mb-10 font-semibold text-soft">Agent Platform</p>
      {children}
    </main>
  );
}
