import { z } from 'zod';

/** Asked again, because deletion cannot be undone. */
export const accountDeletion = z.object({ password: z.string().min(1).max(128) });

export const accountDetail = z.object({
  name: z.string(),
  email: z.string(),
  twoFactorEnabled: z.boolean(),
  /** Where this person is signed in, most recently used first. */
  sessions: z.array(
    z.object({
      id: z.uuid(),
      current: z.boolean(),
      ipAddress: z.string().nullable(),
      userAgent: z.string().nullable(),
      signedInAt: z.iso.datetime(),
    }),
  ),
});
