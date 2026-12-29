import type { PlannedChange, PlanReview } from '@platform/contracts';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

/**
 * Reads the output of `terraform show -json`. Terraform writes secrets into it in plain text, so
 * `withoutValues` runs before a plan is stored: it keeps the names of what changes, and values only of
 * a few settings that decide how dangerous a change is. Code alone rates the changes.
 */

const values = z.record(z.string(), z.unknown());
const change = z.object({
  address: z.string().max(500),
  type: z.string().max(200),
  mode: z.string().default('managed'),
  change: z.object({
    actions: z.array(z.string()),
    before: values.nullish(),
    after: values.nullish(),
    before_sensitive: z.unknown().optional(),
    after_sensitive: z.unknown().optional(),
    after_unknown: z.unknown().optional(),
    replace_paths: z.array(z.array(z.union([z.string(), z.number()]))).nullish(),
    /** Added by `withoutValues`. */
    changed: z.array(z.string()).optional(),
  }),
});
const plan = z.object({
  format_version: z.string(),
  resource_changes: z.array(change).default([]),
  resource_drift: z.array(change).default([]),
});
type Change = z.output<typeof change>;

const SWITCHES = [
  'publicly_accessible',
  'deletion_protection',
  'storage_encrypted',
  'encrypted',
  'skip_final_snapshot',
  'force_destroy',
  'block_public_acls',
  'block_public_policy',
  'ignore_public_acls',
  'restrict_public_buckets',
];
const NETWORKS = [
  'cidr_blocks',
  'ipv6_cidr_blocks',
  'cidr_ipv4',
  'cidr_ipv6',
  'source_ranges',
  'source_address_prefix',
  'source_address_prefixes',
];
/** Of an Azure rule: which way it works, and whether it lets through or stops. */
const RULES: Record<string, string[]> = {
  direction: ['Inbound', 'Outbound'],
  access: ['Allow', 'Deny'],
};
const NETWORK = /^(?:[\da-fA-F.:]+(?:\/\d+)?|\*|Internet)$/;
const MAX_CHANGES = 100;

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Only switches, network ranges and what a rule does with them, and only if they look like that. */
function safeValues(all: z.output<typeof values>, sensitive: unknown): Record<string, unknown> {
  const isSecret = (key: string) =>
    sensitive === true || (isObject(sensitive) && !isEmpty(sensitive[key]));
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(all)) {
    if (isSecret(key)) continue;
    if (SWITCHES.includes(key) && typeof value === 'boolean') kept[key] = value;
    if (NETWORKS.includes(key)) {
      kept[key] = listOf(value).filter((item) => typeof item === 'string' && NETWORK.test(item));
    }
    if (Object.hasOwn(RULES, key) && RULES[key]!.includes(value as string)) kept[key] = value;
    if ((key === 'ingress' || key === 'type') && value) {
      if (key === 'type') {
        if (value === 'ingress' || value === 'egress') kept.type = value;
      } else {
        kept.ingress = listOf(value)
          .filter(isObject)
          .map((rule) => safeValues(rule, undefined));
      }
    }
  }
  return kept;
}
/** Terraform marks parts with empty lists and objects where nothing is sensitive. */
const isEmpty = (mark: unknown): boolean =>
  Array.isArray(mark)
    ? mark.every(isEmpty)
    : isObject(mark)
      ? Object.values(mark).every(isEmpty)
      : !mark;

function strip(item: Change): Change {
  const { before, after, before_sensitive, after_sensitive, after_unknown, actions } = item.change;
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  const unknown = isObject(after_unknown) ? after_unknown : {};
  const changed =
    item.change.changed ??
    keys
      .concat(Object.keys(unknown).filter((key) => !keys.includes(key)))
      .filter((key) => unknown[key] === true || !isDeepStrictEqual(before?.[key], after?.[key]));
  const { address, type, mode } = item;
  const replaced = item.change.replace_paths?.map((path) => path.slice(0, 1));
  return {
    address,
    type,
    mode,
    change: {
      actions,
      before: before && safeValues(before, before_sensitive),
      after: after && safeValues(after, after_sensitive),
      ...(replaced && { replace_paths: replaced }),
      changed: changed.map((key) => key.slice(0, 100)).slice(0, 50),
    },
  };
}

/** Text to text, so that a stored plan is still a plan. Doing it twice changes nothing. */
export function withoutValues(text: string): string {
  const { format_version, resource_changes, resource_drift } = plan.parse(JSON.parse(text));
  const relevant = resource_changes.filter(
    (item) =>
      item.mode === 'managed' && !['no-op', 'read'].includes(item.change.actions[0] ?? 'no-op'),
  );
  return JSON.stringify({
    format_version,
    resource_changes: relevant.map(strip),
    resource_drift: resource_drift.map(strip),
  });
}

const HOLDS_DATA =
  /(?:db_instance|rds_cluster|dynamodb_table|s3_bucket|ebs_volume|efs_file_system|elasticache|opensearch_domain|redshift|docdb|sql_database|storage_bucket|bigquery_(?:dataset|table)|spanner|storage_account|managed_disk|compute_disk|cosmosdb|persistent_volume|kms_key|key_vault|secret)(?!.*_(?:policy|attachment|block|versioning|configuration))/;
const PERMISSIONS =
  /(?:_iam_|_iam$|role_assignment|role_binding|_policy$|cluster_role|service_account)/;
const NETWORK_RULES = /(?:security_group|firewall|network_acl|network_security|network_policy)/;
const EVERYWHERE = ['0.0.0.0/0', '::/0', '*', 'Internet'];

function isOpen(all: z.output<typeof values> | null | undefined): boolean {
  if (!all || all.type === 'egress') return false;
  if (all.direction === 'Outbound' || all.access === 'Deny') return false;
  const own = NETWORKS.some((key) =>
    listOf(all[key]).some((item) => EVERYWHERE.includes(item as string)),
  );
  return own || listOf(all.ingress).some((rule) => isObject(rule) && isOpen(rule));
}

function actionOf(actions: string[]): PlannedChange['action'] {
  if (actions.includes('delete')) return actions.includes('create') ? 'replace' : 'delete';
  if (actions.includes('forget')) return 'forget';
  return actions.includes('create') ? 'create' : 'update';
}

function rate({
  address,
  type,
  change: { actions, before, after, changed, replace_paths },
}: Change): PlannedChange {
  const action = actionOf(actions);
  const risks: string[] = [];
  let level: PlannedChange['level'] = 'ordinary';
  const raise = (to: 'critical' | 'high', risk: string) => {
    risks.push(risk);
    if (level !== 'critical') level = to;
  };
  const isRemoved = action === 'delete' || action === 'replace';
  if (action === 'delete') raise('critical', 'It is deleted.');
  if (action === 'replace') {
    const because = [...new Set(replace_paths?.map(([key]) => String(key)))].join(', ');
    raise('critical', `It is deleted and created again${because && `, because of ${because}`}.`);
  }
  if (isRemoved && HOLDS_DATA.test(type)) {
    raise('critical', 'It holds data or keys, which may be lost with it.');
    if (before?.skip_final_snapshot === true) raise('critical', 'No final snapshot is taken.');
  }
  if (action === 'forget') raise('high', 'Terraform stops managing it, but it keeps running.');
  const touches = action === 'create' ? 'high' : 'critical';
  if (PERMISSIONS.test(type)) raise(touches, 'It changes who may do what.');
  if (NETWORK_RULES.test(type)) raise(touches, 'It changes what can be reached over the network.');
  const isOutgoing = /_egress_rule$/.test(type);
  if (!isOutgoing && isOpen(after) && !isOpen(before)) {
    raise('critical', 'It opens access from anywhere.');
  }

  const turned = (key: string, to: boolean) => after?.[key] === to && before?.[key] !== to;
  if (turned('publicly_accessible', true)) raise('high', 'It becomes reachable from the internet.');
  if (before && turned('deletion_protection', false)) {
    raise('high', 'Its protection against deletion is turned off.');
  }
  if (turned('storage_encrypted', false) || turned('encrypted', false)) {
    raise('high', 'Its storage is not encrypted.');
  }
  if (before && turned('force_destroy', true)) {
    raise('high', 'From now on it can be deleted together with its content.');
  }
  if (SWITCHES.slice(-4).some((key) => turned(key, false))) {
    raise('high', 'It no longer blocks public access.');
  }
  return { address, action, level, risks, changed: action === 'update' ? (changed ?? []) : [] };
}

export function reviewPlan(text: string): PlanReview {
  // Also when it is already stripped: this is the only door.
  const { resource_changes, resource_drift } = plan.parse(JSON.parse(withoutValues(text)));
  const order = ['critical', 'high', 'ordinary'];
  const rated = resource_changes
    .map(rate)
    .sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level));
  const counts = { create: 0, update: 0, delete: 0, replace: 0, forget: 0 };
  for (const { action } of rated) counts[action]++;
  return {
    counts,
    changes: rated.slice(0, MAX_CHANGES),
    left: Math.max(0, rated.length - MAX_CHANGES),
    drift: resource_drift
      .slice(0, MAX_CHANGES)
      .map(({ address, change: { changed } }) => ({ address, changed: changed ?? [] })),
  };
}
