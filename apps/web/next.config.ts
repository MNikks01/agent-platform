import type { NextConfig } from 'next';
import { join } from 'node:path';

export default {
  output: 'standalone',
  outputFileTracingRoot: join(import.meta.dirname, '../..'),
  transpilePackages: ['@platform/contracts'],
  poweredByHeader: false,
  // Where the API has a different domain (docs/deployment.md, free hosting), browsers would not send it
  // our cookies. Then API_ORIGIN is this app, which passes the calls on. Read at build time.
  rewrites: () =>
    Promise.resolve(
      process.env.BACKEND_ORIGIN
        ? [
            {
              source: '/api/v1/:path*',
              destination: `${new URL(process.env.BACKEND_ORIGIN).origin}/api/v1/:path*`,
            },
          ]
        : [],
    ),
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
