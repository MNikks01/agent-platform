import { z } from 'zod';
import { workspaceParams } from './api.ts';

export const INTEGRATION_KINDS = [
  'prometheus',
  'loki',
  'kubernetes',
  'kubernetes_changes',
] as const;
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number];

const secret = z.string().min(1).max(4_000);
export const integrationCredential = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('basic'), username: z.string().min(1).max(200), password: secret }),
  z.object({
    type: z.literal('bearer'),
    // Anything else would break the header it is sent in.
    token: secret.regex(/^[\x21-\x7e]+$/, 'Must be a token without spaces'),
    /** Of a private certificate authority. Only what it signed is then trusted, for this system. */
    certificate: z
      .string()
      .trim()
      .max(20_000)
      .regex(/^(-----BEGIN CERTIFICATE-----[\w\s+/=]+-----END CERTIFICATE-----\s*)*$/, {
        error: 'Must be a certificate that starts with -----BEGIN CERTIFICATE-----',
      })
      .optional(),
  }),
]);
export type IntegrationCredential = z.output<typeof integrationCredential>;

export const integrationInput = z.object({
  url: z
    .url({ protocol: /^https?$/ })
    .max(500)
    .refine((value) => {
      const { username, password, search, hash } = new URL(value);
      return !username && !password && !search && !hash;
    }, 'Give the address alone, without a password or parameters')
    .transform((value) => value.replace(/\/+$/, '')),
  /** Always sent whole: a stored secret is never sent to an address it was not given for. */
  credential: integrationCredential,
});
export type IntegrationInput = z.output<typeof integrationInput>;

export const integrationParams = workspaceParams.extend({ kind: z.enum(INTEGRATION_KINDS) });
export const integration = z.object({
  kind: z.enum(INTEGRATION_KINDS),
  url: z.string(),
  /** The secret itself never leaves the server. */
  credentialType: z.enum(['none', 'basic', 'bearer']),
  updatedAt: z.iso.datetime(),
  /** Periods in which it worked, or did not. The newest first. */
  states: z.array(
    z.object({
      ok: z.boolean(),
      problem: z.string().nullable(),
      since: z.iso.datetime(),
      checkedAt: z.iso.datetime(),
    }),
  ),
});
export const integrationCheck = z.object({ ok: z.boolean(), problem: z.string().nullable() });
