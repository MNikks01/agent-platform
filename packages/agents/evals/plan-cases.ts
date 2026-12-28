import type { PlannedChange } from '@platform/contracts';

/** Changes as `terraform show -json` writes them, with the parts that matter here. */
export interface PlanCase {
  name: string;
  type: string;
  actions: string[];
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  replacePaths?: string[][];
  level: PlannedChange['level'];
  /** In order. Nothing else may be said. */
  risks: RegExp[];
}
const DELETED = /^It is deleted\.$/;
const DATA = /holds data/;
const NETWORK = /over the network/;

export const planCases: PlanCase[] = [
  {
    name: 'a new server',
    type: 'aws_instance',
    actions: ['create'],
    after: { ami: 'x' },
    level: 'ordinary',
    risks: [],
  },
  {
    name: 'a new tag',
    type: 'aws_instance',
    actions: ['update'],
    before: { tags: {} },
    after: { tags: { a: 'b' } },
    level: 'ordinary',
    risks: [],
  },
  {
    name: 'a database goes away',
    type: 'aws_db_instance',
    actions: ['delete'],
    before: { skip_final_snapshot: true },
    level: 'critical',
    risks: [DELETED, DATA, /final snapshot/],
  },
  {
    name: 'a database is made anew',
    type: 'aws_db_instance',
    actions: ['create', 'delete'],
    before: { engine: 'a' },
    after: { engine: 'b' },
    replacePaths: [['engine']],
    level: 'critical',
    risks: [/again, because of engine/, DATA],
  },
  {
    name: 'a bucket policy goes away',
    type: 'aws_s3_bucket_policy',
    actions: ['delete'],
    before: {},
    level: 'critical',
    risks: [DELETED, /who may do what/],
  },
  {
    name: 'a role may do more',
    type: 'aws_iam_role_policy',
    actions: ['update'],
    before: { policy: 'a' },
    after: { policy: 'b' },
    level: 'critical',
    risks: [/who may do what/],
  },
  {
    name: 'a firewall opens to everyone',
    type: 'aws_security_group',
    actions: ['update'],
    before: { ingress: [{ from_port: 22, cidr_blocks: ['10.0.0.0/8'] }] },
    after: { ingress: [{ from_port: 22, cidr_blocks: ['0.0.0.0/0'] }] },
    level: 'critical',
    risks: [NETWORK, /from anywhere/],
  },
  {
    name: 'a rule lets everything out',
    type: 'aws_security_group_rule',
    actions: ['create'],
    after: { type: 'egress', cidr_blocks: ['0.0.0.0/0'] },
    level: 'high',
    risks: [NETWORK],
  },
  {
    name: 'it was open before',
    type: 'google_compute_firewall',
    actions: ['update'],
    before: { source_ranges: ['0.0.0.0/0'] },
    after: { source_ranges: ['0.0.0.0/0'], description: 'x' },
    level: 'critical',
    risks: [NETWORK],
  },
  {
    name: 'safeguards are removed',
    type: 'aws_db_instance',
    actions: ['update'],
    before: { deletion_protection: true, publicly_accessible: false },
    after: { deletion_protection: false, publicly_accessible: true },
    level: 'high',
    risks: [/reachable from the internet/, /protection against deletion/],
  },
  {
    name: 'a bucket may become public',
    type: 'aws_s3_bucket_public_access_block',
    actions: ['update'],
    before: { block_public_acls: true },
    after: { block_public_acls: false },
    level: 'high',
    risks: [/blocks public access/],
  },
  {
    name: 'it is only forgotten',
    type: 'aws_instance',
    actions: ['forget'],
    before: {},
    level: 'high',
    risks: [/stops managing/],
  },
];

export const planText = (cases: PlanCase[], drift: PlanCase[] = []) => {
  const write = ({ type, actions, before, after, replacePaths }: PlanCase, index: number) => ({
    address: `${type}.item${index}`,
    mode: 'managed',
    type,
    change: {
      actions,
      before: before ?? null,
      after: after ?? null,
      after_unknown: {},
      before_sensitive: {},
      after_sensitive: {},
      ...(replacePaths && { replace_paths: replacePaths }),
    },
  });
  return JSON.stringify({
    format_version: '1.2',
    variables: { password: { value: 'hunter2-variable' } },
    resource_changes: cases.map(write),
    resource_drift: drift.map(write),
  });
};
