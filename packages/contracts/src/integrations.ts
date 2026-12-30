import { z } from 'zod';
import { workspaceParams } from './api.ts';

export const INTEGRATION_KINDS = [
  'prometheus',
  'loki',
  'kubernetes',
  'kubernetes_changes',
  'github',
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
  /** The workspace's own GitHub App. Keys for single repositories are made from it when they are needed. */
  z.object({
    type: z.literal('github_app'),
    appId: z
      .string()
      .trim()
      .regex(/^[\w.]{1,100}$/, 'Copy the App ID from the settings of the App'),
    installationId: z
      .string()
      .trim()
      .regex(/^\d{1,20}$/, 'Copy the number at the end of the address of the installation'),
    privateKey: z
      .string()
      .trim()
      .max(10_000)
      .regex(
        /^-----BEGIN (RSA )?PRIVATE KEY-----[\w\s+/=]+-----END (RSA )?PRIVATE KEY-----$/,
        'Paste the whole file, from -----BEGIN to the last dashes',
      ),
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

/** Only repositories on github.com can be opened, so an App of another server would be of no use. */
export const GITHUB_API = 'https://api.github.com';
/** Each kind of system has its own way to sign in. */
export const fitsKind = (kind: IntegrationKind, { url, credential }: IntegrationInput) =>
  kind === 'github'
    ? credential.type === 'github_app' && url === GITHUB_API
    : credential.type !== 'github_app';

export const integrationParams = workspaceParams.extend({ kind: z.enum(INTEGRATION_KINDS) });
export const integration = z.object({
  kind: z.enum(INTEGRATION_KINDS),
  url: z.string(),
  /** The secret itself never leaves the server. */
  credentialType: z.enum(['none', 'basic', 'bearer', 'github_app']),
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
