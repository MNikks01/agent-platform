import { createPublicKey } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { checkSeals, type SealProof } from './audit-proof.ts';

/**
 * Checks audit logs without the platform: from the copies, from the database, or both against each
 * other. It has the public key only, so it can check and cannot sign. Run it on another machine.
 */

export interface Sources {
  /** More than one after the signing key was replaced. */
  publicKeys: (string | Buffer)[];
  /** A folder with downloaded copies. */
  directory?: string | undefined;
  /** Signs in as `platform_auditor`, which can only read. */
  database?: string | undefined;
}

type Logs = Map<string, SealProof[]>;

function byWorkspace(seals: SealProof[]): Logs {
  const logs: Logs = new Map();
  for (const seal of seals)
    logs.set(seal.workspaceId, [...(logs.get(seal.workspaceId) ?? []), seal]);
  for (const log of logs.values()) log.sort((a, b) => a.number - b.number);
  return logs;
}

async function fromDirectory(directory: string): Promise<Logs> {
  const files = await readdir(directory, { recursive: true });
  const seals = [];
  for (const file of files.filter((name) => name.endsWith('.json'))) {
    seals.push(JSON.parse(await readFile(join(directory, file), 'utf8')) as SealProof);
  }
  return byWorkspace(seals);
}

async function fromDatabase(url: string): Promise<Logs> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    // The expression of `audit_text` is written out: whoever changes entries could change functions too.
    const { rows } = await client.query<SealProof>(`
      select s.workspace_id as "workspaceId", s.number, s.hash, s.signature,
             coalesce(lag(s.hash) over (partition by s.workspace_id order by s.number), '') as previous,
             array(select jsonb_build_array(
                     l.id, l.workspace_id, l.actor_user_id, l.action, l.target_type, l.target_id,
                     l.metadata, l.request_id, extract(epoch from l.created_at))::text
                   from audit_log l
                   where l.workspace_id = s.workspace_id and l.seal = s.number order by l.id) as entries
      from audit_seal s`);
    return byWorkspace(rows);
  } finally {
    await client.end();
  }
}

/** Every problem found, and how many seals were looked at. */
export async function verifyAudit({ publicKeys, directory, database }: Sources) {
  const keys = publicKeys.map((key) => createPublicKey(key));
  const copies = directory === undefined ? undefined : await fromDirectory(directory);
  const current = database === undefined ? undefined : await fromDatabase(database);
  const problems: string[] = [];
  let seals = 0;
  for (const [name, logs] of [
    ['copy', copies],
    ['database', current],
  ] as const) {
    for (const [workspace, log] of logs ?? []) {
      seals += log.length;
      problems.push(...checkSeals(log, keys).map((what) => `${workspace}, ${name}: ${what}`));
    }
  }
  if (copies && current) {
    for (const [workspace, log] of copies) {
      const now = current.get(workspace);
      // Deleting a workspace deletes its log, which is allowed. The copy stays.
      if (!now) continue;
      for (const { number, hash } of log) {
        if (now[number - 1]?.hash !== hash) {
          problems.push(`${workspace}: seal ${number} differs between copy and database`);
        }
      }
    }
  }
  return { seals, problems };
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      key: { type: 'string', multiple: true },
      database: { type: 'boolean', default: false },
    },
  });
  const url = process.env.AUDITOR_DATABASE_URL;
  if (!values.key || (values.database ? !url : !positionals[0])) {
    process.stderr.write(
      'Usage: verify-audit --key public.pem [--database] [FOLDER]\n--database reads AUDITOR_DATABASE_URL.\n',
    );
    process.exit(2);
  }
  const { seals, problems } = await verifyAudit({
    publicKeys: await Promise.all(values.key.map((file) => readFile(file))),
    directory: positionals[0],
    database: values.database ? url : undefined,
  });
  process.stdout.write(
    [...problems, `${seals} seals checked, ${problems.length} problems`, ''].join('\n'),
  );
  process.exit(problems.length || !seals ? 1 : 0);
}
