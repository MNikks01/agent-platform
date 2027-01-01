import type { NextConfig } from 'next';
import { join } from 'node:path';
import { apiOrigin } from './src/lib/server-config.ts';

export default {
  output: 'standalone',
  outputFileTracingRoot: join(import.meta.dirname, '../..'),
  transpilePackages: ['@platform/contracts'],
  poweredByHeader: false,
  // Where the API has a different domain (docs/deployment.md, free hosting), browsers would not send it
  // our cookies. Then API_ORIGIN is this app, which passes the calls on. Read at build time.
  rewrites: () => {
    if (!process.env.BACKEND_ORIGIN) return Promise.resolve([]);
    // A wrong address ends the build, so the version before stays online.
    apiOrigin();
    const { origin } = new URL(process.env.BACKEND_ORIGIN);
    return Promise.resolve([{ source: '/api/v1/:path*', destination: `${origin}/api/v1/:path*` }]);
  },
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ]),
} satisfies NextConfig;
