'use client';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, MotionConfig } from 'motion/react';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../lib/api.ts';

/** A lost session is handled once, here, whichever request notices it. */
function signInAgain(error: unknown): void {
  if (!(error instanceof ApiError) || error.code !== 'UNAUTHENTICATED') return;
  const here = location.pathname + location.search;
  location.replace(`/sign-in?next=${encodeURIComponent(here)}`);
}

const features = () => import('../lib/motion-features.ts').then((module) => module.default);

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({ onError: signInAgain }),
        mutationCache: new MutationCache({ onError: signInAgain }),
        defaultOptions: {
          queries: {
            staleTime: 5_000,
            // Asking again helps only if the server was unwell.
            retry: (count, error) =>
              count < 2 && error instanceof ApiError && (error.status === 0 || error.status >= 500),
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <LazyMotion features={features} strict>
        <MotionConfig
          reducedMotion="user"
          transition={{ duration: 0.45, ease: [0.2, 0.8, 0.2, 1] }}
        >
          {children}
        </MotionConfig>
      </LazyMotion>
    </QueryClientProvider>
  );
}
