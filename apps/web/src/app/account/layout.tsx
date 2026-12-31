import type { ReactNode } from 'react';
import { Brand } from '../../components/icons.tsx';

export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-8 sm:px-8 sm:pb-24">
      <div className="mb-12">
        <Brand />
      </div>
      {children}
    </main>
  );
}
