import { parseEnv } from '@platform/contracts';
import { integrationSettings } from '@platform/integrations';
import { z } from 'zod';

const secret = z.string().min(32, 'must be at least 32 characters');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'production']),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(0).max(65_535).default(4000),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
    /** Public origin of this API. Emailed links and cookie security derive from it. */
    API_ORIGIN: z.url({ protocol: /^https?$/ }),
    /** Origin of the web application: the only origin CORS and auth redirects accept. */
    WEB_ORIGIN: z.url({ protocol: /^https?$/ }),
    /** IPs or CIDR ranges of reverse proxies whose X-Forwarded-For is believed. */
    TRUSTED_PROXIES: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean),
      ),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    AUTH_SECRET: secret,
    ...integrationSettings,
    /** Requests per minute per client IP. */
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(300),
    AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(20),
    /** Unfinished runs a workspace may have at once. */
    MAX_ACTIVE_RUNS: z.coerce.number().int().min(1).default(20),
    /** Suggested in the form of each agent, and used when a request names none. Needs a key in the worker. */
    DEFAULT_MODEL: z
      .string()
      .regex(/^[\w-]+\/\S+$/)
      .max(100)
      .default('anthropic/claude-sonnet-5-6'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    for (const key of ['API_ORIGIN', 'WEB_ORIGIN'] as const) {
      if (!env[key].startsWith('https://')) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'must use https in production' });
      }
    }
    if (/change-?me|development/i.test(env.AUTH_SECRET)) {
      ctx.addIssue({ code: 'custom', path: ['AUTH_SECRET'], message: 'is a placeholder' });
    }
    if (Buffer.from(env.ENCRYPTION_KEYS, 'base64').includes('development')) {
      ctx.addIssue({ code: 'custom', path: ['ENCRYPTION_KEYS'], message: 'is a placeholder' });
    }
  })
  .transform((env) => ({
    ...env,
    API_ORIGIN: new URL(env.API_ORIGIN).origin,
    WEB_ORIGIN: new URL(env.WEB_ORIGIN).origin,
  }));

export type Config = z.output<typeof schema>;

export const loadConfig = (env: Record<string, string | undefined>): Config =>
  parseEnv(schema, env);
