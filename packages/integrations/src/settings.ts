import { z } from 'zod';
import { parseNetworks } from './networks.ts';
import { createSecretBox } from './secret-box.ts';

const works = (use: (value: string) => unknown) => (value: string) => {
  try {
    use(value);
    return true;
  } catch {
    // Zod reports it, without the value: it may be a key.
    return false;
  }
};

/** Settings that the API and the worker share. Both must have the same values. */
export const integrationSettings = {
  ENCRYPTION_KEYS: z
    .string()
    .refine(works(createSecretBox), 'must be 32 bytes in base64, or several of those, by commas'),
  /** Internal networks that workspaces may connect to. Empty allows the public internet only. */
  INTEGRATION_NETWORKS: z
    .string()
    .default('')
    .refine(works(parseNetworks), 'must be networks such as 10.0.0.0/8, separated by commas'),
};
