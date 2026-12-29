import {
  integrationCredential,
  type IntegrationCredential,
  type IntegrationInput,
  type IntegrationKind,
} from '@platform/contracts';
import { schema, type Transaction } from '@platform/database';
import { eq, sql } from 'drizzle-orm';
import type { SecretBox } from './secret-box.ts';

/** Where a workspace's own system is, and how to sign in to it. Never leaves the server. */
export interface Connection {
  url: string;
  credential: IntegrationCredential;
}

export type Connections = Partial<Record<IntegrationKind, Connection>>;

const { integration } = schema;
/** What a stored credential is bound to: moved to another row or address, it no longer opens. */
export const contextOf = (workspaceId: string, kind: IntegrationKind, url: string) =>
  JSON.stringify([workspaceId, kind, url]);

/** All of these need a transaction with the workspace's context. */
export async function saveConnection(
  tx: Transaction,
  box: SecretBox,
  workspaceId: string,
  kind: IntegrationKind,
  { url, credential }: IntegrationInput,
) {
  const values = {
    url,
    credentialType: credential.type,
    sealedCredential: box.seal(JSON.stringify(credential), contextOf(workspaceId, kind, url)),
  };
  const [row] = await tx
    .insert(integration)
    .values({ workspaceId, kind, ...values })
    .onConflictDoUpdate({
      target: [integration.workspaceId, integration.kind],
      set: { ...values, updatedAt: sql`now()` },
    })
    .returning();
  return row!;
}

export async function loadConnections(
  tx: Transaction,
  box: SecretBox,
  workspaceId: string,
): Promise<Connections> {
  const rows = await tx.select().from(integration).where(eq(integration.workspaceId, workspaceId));
  return Object.fromEntries(
    rows.map(({ kind, url, sealedCredential }) => {
      const secret = box.open(sealedCredential, contextOf(workspaceId, kind, url));
      return [kind, { url, credential: integrationCredential.parse(JSON.parse(secret)) }];
    }),
  );
}
