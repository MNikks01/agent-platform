import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { apiOrigin } from '../lib/server-config.ts';
import './globals.css';
import { Providers } from './providers.tsx';

export const metadata: Metadata = {
  title: { default: 'Agent Platform', template: '%s | Agent Platform' },
  robots: { index: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = (await cookies()).get('theme')?.value === 'light' ? 'light' : 'dark';
  return (
    <html lang="en" data-theme={theme} data-api-origin={apiOrigin()} suppressHydrationWarning>
      <body className="min-h-dvh font-sans leading-normal">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
