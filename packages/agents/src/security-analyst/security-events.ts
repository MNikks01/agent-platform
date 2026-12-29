import ipaddr from 'ipaddr.js';
import { withoutSecrets } from '../shared/signals.ts';

/** One thing that happened, in the same words whatever wrote it down. */
export interface SecurityEvent {
  /** In seconds. */
  time: number;
  source: 'logs' | 'audit';
  category:
    | 'sign_in'
    | 'denied'
    | 'privilege'
    | 'admin_command'
    | 'protection'
    | 'token_reuse'
    | 'token_invalid';
  outcome: 'success' | 'failure';
  identity: string | null;
  address: string | null;
  resource: string | null;
  text: string;
}

/** Asked of the log system, so that only lines that could matter are sent. */
export const LOG_FILTER =
  '(?i)(password|publickey|log.?in|logged|sign.?in|signed|authent|sudo|forbidden|denied|unauthori|permission|role|grant|40[13]|(token|jwt|api.?key).{0,40}(re-?us|replay|revok|invalid|malformed|signature)|(re-?us|replay|revok|invalid|malformed).{0,40}(token|jwt|api.?key))';

const MAX_LINE = 2_000;
/** An attacker chooses the names they try, so a name is short and has no line breaks. */
const name = (value: string | undefined) => {
  const clean = value
    ?.replace(/\p{C}+/gu, ' ')
    .trim()
    .slice(0, 100)
    .toLowerCase();
  return clean || null;
};
const addressOf = (value: string | undefined) =>
  value && ipaddr.isValid(value) ? ipaddr.process(value).toString() : null;

// The last "from" counts: the name before it could contain one of its own.
const SSH =
  /\b(Failed|Accepted) (\S+) for (invalid user )?(.*) from (\S+) port \d+(?: ssh2)?(?:: .*)?$/;
const SUDO = /(?:^|sudo(?:\[\d+\])?:\s+)(\S+) : (.*?)\bTTY=.*?\bUSER=(\S+) ; COMMAND=(.*)$/;

const FIELDS = {
  identity: [
    'user',
    'username',
    'user_name',
    'email',
    'actor',
    'login',
    'principal',
    'subject',
    'account',
  ],
  address: [
    'ip',
    'client_ip',
    'clientip',
    'remote_ip',
    'remote_addr',
    'remoteaddress',
    'source_ip',
    'src_ip',
    'ip_address',
  ],
  action: ['event', 'action', 'event_type', 'msg', 'message'],
  outcome: ['outcome', 'result', 'success', 'status', 'status_code', 'reason', 'error'],
  resource: ['resource', 'path', 'url', 'target', 'object', 'role'],
};

/** Reads JSON and key=value lines. Names are compared without case or nesting. */
function fieldsOf(line: string): Map<string, string> | undefined {
  const fields = new Map<string, string>();
  if (line.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return undefined; // Cut off or not JSON after all.
    }
    const add = (object: object, depth: number, parent: string) => {
      // {"user": {"email": "…"}} names a user too.
      const own = object as Record<string, unknown>;
      const called = own.email ?? own.username ?? own.name ?? own.id;
      if (parent && !fields.has(parent) && ['string', 'number'].includes(typeof called)) {
        fields.set(parent, String(called));
      }
      for (const [key, value] of Object.entries(object) as [string, unknown][]) {
        const field = key.toLowerCase();
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          if (!fields.has(field)) fields.set(field, String(value));
        } else if (value && typeof value === 'object' && depth < 2) add(value, depth + 1, field);
      }
    };
    if (parsed && typeof parsed === 'object') add(parsed, 0, '');
  } else {
    for (const [, key, value] of line.matchAll(/([a-zA-Z_][\w.]{0,40})=("[^"]*"|\S+)/g)) {
      const field = key!.toLowerCase();
      if (!fields.has(field)) fields.set(field, value!.replace(/^"|"$/g, ''));
    }
  }
  return fields.size ? fields : undefined;
}

const SIGN_IN =
  /log[\s_.-]?(?:in|on)\b|logged[\s_.-]?in|sign[\s_.-]?in|signed[\s_.-]?in|authenticat/i;
const NEGATIVE = /fail|invalid|incorrect|denied|reject|wrong|unsuccessful|bad[\s_-]/i;
const POSITIVE = /succe|accepted|logged[\s_.-]?in|signed[\s_.-]?in|granted|allowed/i;
const DENIED =
  /forbidden|access[\s_.-]?denied|permission[\s_.-]?denied|not[\s_.-]?authori[sz]ed|unauthori[sz]ed/i;
const PRIVILEGE =
  /(?:role|permission|privilege|admin|policy)\w*[\s_.-]+(?:\w+[\s_.-]+)?(?:chang|add|grant|assign|updat|attach|creat)|(?:grant|assign|promot|elevat|add)\w*[\s_.-]+(?:\w+[\s_.-]+){0,3}(?:role|permission|privilege|admin|policy)/i;

const NAMED = '(?:token|jwt|api[\\s_.-]?key)';
const near = (words: string) =>
  new RegExp(`${NAMED}.{0,40}(?:${words})|(?:${words}).{0,40}${NAMED}`, 'i');
const TOKEN_REUSED = near('re-?us(?:e|ed|ing)|replay');
const TOKEN_REVOKED = near('revoked|blacklisted|blocklisted');
const TOKEN_INVALID = near('invalid|malformed|bad[\\s_-]signature|signature');
/** Ordinary trouble of forms and parsers. An expired token is ordinary as well, so it is not looked for. */
const OTHER_TOKEN = /[cx]srf|unexpected|syntax|json|pars(?:e|ing)/i;

/** Undefined for a line that says nothing about sign-ins or permissions, or that is not understood. */
export function eventFromLine(time: number, raw: string): SecurityEvent | undefined {
  const line = raw.trim().slice(0, MAX_LINE);
  const base = { time, source: 'logs' as const, text: withoutSecrets(line).slice(0, 300) };
  const ssh = SSH.exec(line);
  if (ssh) {
    const [, result, , , user, from] = ssh;
    return {
      ...base,
      category: 'sign_in',
      outcome: result === 'Accepted' ? 'success' : 'failure',
      identity: name(user),
      address: addressOf(from),
      resource: null,
    };
  }
  const sudo = SUDO.exec(line);
  if (sudo) {
    const [, user, problem, target] = sudo;
    const failed = /incorrect password|NOT in sudoers|not allowed/i.test(problem!);
    return {
      ...base,
      category: failed ? 'denied' : 'admin_command',
      outcome: failed ? 'failure' : 'success',
      identity: name(user),
      address: null,
      resource: name(target),
    };
  }
  const fields = fieldsOf(line);
  if (!fields) return undefined;
  const first = (names: string[]) => names.map((key) => fields.get(key)).find(Boolean);
  const action = first(FIELDS.action) ?? '';
  const results = FIELDS.outcome.map((key) => fields.get(key) ?? '');
  const result = results.join(' ');
  const common = {
    ...base,
    identity: name(first(FIELDS.identity)),
    address: addressOf(first(FIELDS.address)),
    // Addresses of pages can carry tokens behind the question mark.
    resource: name(withoutSecrets(first(FIELDS.resource)?.replace(/[?#].*$/s, '') ?? '')),
  };
  const negative = NEGATIVE.test(`${action} ${result}`) || /\b(?:false|40[13])\b/.test(result);
  const words = `${action} ${result}`;
  if (!OTHER_TOKEN.test(words)) {
    // Taking a token back is ordinary. Using one that was taken back is not.
    if (TOKEN_REUSED.test(words) || (TOKEN_REVOKED.test(words) && negative)) {
      return { ...common, category: 'token_reuse', outcome: 'failure' };
    }
    if (TOKEN_INVALID.test(words)) {
      return { ...common, category: 'token_invalid', outcome: 'failure' };
    }
  }
  if (SIGN_IN.test(action)) {
    if (negative) return { ...common, category: 'sign_in', outcome: 'failure' };
    const positive = POSITIVE.test(`${action} ${result}`) || /\b(?:true|ok|20\d)\b/i.test(result);
    // "Showing the login page" is not a sign-in.
    return positive ? { ...common, category: 'sign_in', outcome: 'success' } : undefined;
  }
  if (DENIED.test(`${action} ${result}`) || /\b403\b/.test(result)) {
    return { ...common, category: 'denied', outcome: 'failure' };
  }
  if (PRIVILEGE.test(action) && !negative) {
    return { ...common, category: 'privilege', outcome: 'success' };
  }
  return undefined;
}

export interface AuditRecord {
  time: number;
  actor: string;
  action: string;
  targetType: string;
  target: string;
  metadata: Record<string, unknown>;
}

/** This platform's own audit log. Only what gives power or removes a safeguard counts. */
export function eventFromAudit(record: AuditRecord): SecurityEvent | undefined {
  const { time, actor, action, target, metadata } = record;
  const base = {
    time,
    source: 'audit' as const,
    outcome: 'success' as const,
    identity: name(actor),
    address: null,
  };
  const role = typeof metadata.role === 'string' ? metadata.role : metadata.to;
  switch (action) {
    case 'member.role_changed':
    case 'invitation.created':
      if (role !== 'OWNER' && role !== 'ADMIN') return undefined;
      return {
        ...base,
        category: 'privilege',
        resource: name(target),
        text: `${action === 'invitation.created' ? 'Invited someone as' : 'Made someone'} ${role} in this workspace`,
      };
    case 'workspace.updated':
      if (metadata.allowSelfApproval !== true) return undefined;
      return {
        ...base,
        category: 'protection',
        resource: 'approvals',
        text: 'Allowed people to approve their own runs in this workspace',
      };
    default:
      return undefined;
  }
}
