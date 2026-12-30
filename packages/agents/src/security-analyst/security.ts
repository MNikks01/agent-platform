import { defineAgent, defineTool, RunError, ToolError } from '@platform/agent-runtime';
import {
  securityFinding,
  securityIncident,
  securityReport,
  type SecurityFinding,
  type SecurityIncident,
  type SecurityReport,
} from '@platform/contracts';
import { z } from 'zod';
import {
  assess,
  byWeight,
  correlate,
  detect,
  TITLES,
  type Finding,
  type Importance,
} from './detections.ts';
import {
  containmentTools,
  judgeEnd,
  memberSessions,
  NOT_COVERED,
  type Sessions,
} from './containment.ts';
import { explain } from '../shared/explain.ts';
import { noMonitoring, type Monitoring, type MonitoringContext } from '../shared/monitoring.ts';
import { notConfigured } from '../shared/not-configured.ts';
import {
  eventFromAudit,
  eventFromLine,
  LOG_FILTER,
  type AuditRecord,
  type SecurityEvent,
} from './security-events.ts';

/**
 * Looks for signs of an attack in sign-in logs and this workspace's audit log. Code reads the lines,
 * finds patterns, joins them and scores them. The model only explains the result, and sees neither log
 * lines nor names: people and addresses are numbered before it is asked, and put back afterwards.
 * What it can do to a member after approval is apart, in containment.ts.
 */

export type AuditSource = (
  span: { from: number; to: number },
  context: MonitoringContext,
) => Promise<{ complete: boolean; records: AuditRecord[] }>;
export interface SecuritySources {
  monitoring: Monitoring;
  audit: AuditSource;
  past: PastReviews;
  sessions: Sessions;
}

const HOUR = 3_600;
const SLICES = 12;
const LINES = 2_000;
const MAX_INCIDENTS = 15;
const MAX_LISTED = 20;
const MAX_NAMES = 30;
/** Tried in this order. Loki 3 adds the first to everything it stores. */
const COMMON_LABELS = ['service_name', 'app', 'job', 'container', 'host'];

const span = z.object({ from: z.number(), start: z.number(), to: z.number() });
const source = securityReport.shape.sources.element;
const importance = z.enum(['low', 'normal', 'high']);
const incident = securityIncident.omit({
  explanation: true,
  harmlessExplanation: true,
  containment: true,
  recovery: true,
});

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const messageOf = (error: unknown): string => {
  if (error instanceof ToolError) return error.message;
  throw error;
};

interface Read {
  events: SecurityEvent[];
  source: z.output<typeof source>;
}
const unavailable = (name: string, note: string): Read => ({
  events: [],
  source: { name, state: 'unavailable', events: 0, note },
});

async function readLogs(
  monitoring: Monitoring,
  { from, start: examined, to }: z.output<typeof span>,
  streams: string,
  context: MonitoringContext,
): Promise<Read> {
  const name = 'Sign-in and access logs (Loki)';
  try {
    if (!(await monitoring.connected(context)).logs) {
      return unavailable(
        name,
        'Loki is not connected. An owner or admin can connect it in Settings.',
      );
    }
    let where: Matcher | undefined = matcherOf(streams);
    if (!where) {
      const labels = await monitoring.logLabels({ from, to, step: 60 }, context);
      const label = COMMON_LABELS.find((common) => labels.some((item) => item.label === common));
      if (!label)
        return unavailable(name, 'It has no logs with a label this agent knows. Name one.');
      where = { label, op: '=~', value: '.+' };
    }
    const query = { where: [where], contains: '', matching: LOG_FILTER };
    const width = (to - from) / SLICES;
    const events: SecurityEvent[] = [];
    let lines = 0;
    let complete = true;
    let stopped = '';
    for (let index = 0; index < SLICES; index++) {
      const start = from + index * width;
      const slice = { from: start, to: start + width, step: 60, limit: LINES };
      let read;
      try {
        read = await monitoring.logLines(query, slice, context);
      } catch (error) {
        // Without the time that was asked about, the rest is of no use.
        if (start <= examined) throw error;
        stopped = ` Reading stopped at ${iso(start)}: ${messageOf(error)}.`;
        break;
      }
      lines += read.lines.length;
      complete &&= read.lines.length < LINES;
      events.push(...read.lines.flatMap(({ time, line }) => eventFromLine(time, line) ?? []));
    }
    const understood = `${events.length} of ${lines} lines that could matter were understood.`;
    return {
      events,
      source: stopped
        ? { name, state: 'partly_read', events: events.length, note: understood + stopped }
        : complete
          ? { name, state: 'read', events: events.length, note: understood }
          : {
              name,
              state: 'partly_read',
              events: events.length,
              note: `${understood} There were more than could be read, so something may be missing.`,
            },
    };
  } catch (error) {
    return unavailable(name, `${messageOf(error)}.`);
  }
}

async function readAudit(
  audit: AuditSource,
  { from, to }: z.output<typeof span>,
  context: MonitoringContext,
): Promise<Read> {
  const name = 'Audit log of this workspace';
  try {
    const { complete, records } = await audit({ from, to }, context);
    const events = records.flatMap((record) => eventFromAudit(record) ?? []);
    return {
      events,
      source: {
        name,
        state: complete ? 'read' : 'partly_read',
        events: events.length,
        note: complete ? '' : 'Only the newest entries were read.',
      },
    };
  } catch (error) {
    return unavailable(name, `${messageOf(error)}.`);
  }
}

type Matcher = Parameters<Monitoring['logLines']>[0]['where'][number];
const STREAMS = /^([a-zA-Z_][a-zA-Z0-9_]{0,99})=(.{1,200})$/;
function matcherOf(streams: string): Matcher | undefined {
  const [, label, value] = STREAMS.exec(streams) ?? [];
  return label && value ? { label, op: '=', value } : undefined;
}

const present = (finding: Finding, id: string): SecurityFinding => {
  const { kind, text, events, identities, addresses, resources } = finding;
  // The first ones and the very last, which is often the one that worked.
  const listed =
    events.length > MAX_LISTED ? [...events.slice(0, MAX_LISTED - 1), events.at(-1)!] : events;
  return {
    id,
    kind,
    text,
    from: iso(events[0]!.time),
    to: iso(events.at(-1)!.time),
    count: events.length,
    identities: identities.slice(0, MAX_NAMES),
    addresses: addresses.slice(0, MAX_NAMES),
    resources: resources.slice(0, MAX_NAMES),
    events: listed.map(({ time, source: from, text: line }) => ({
      at: iso(time),
      source: from,
      text: line,
    })),
  };
};

/** Findings and incidents, the most severe first, ready to be shown. */
export function analyse(events: SecurityEvent[], start: number, weight: Importance) {
  const groups = correlate(detect(events, start))
    .map((group) => ({ group, ...assess(group, weight) }))
    .sort((a, b) => b.score - a.score);
  const findings: SecurityFinding[] = [];
  let unlisted = 0;
  const incidents = groups.slice(0, MAX_INCIDENTS).map(({ group, ...assessment }, index) => {
    const worst = new Set([...group].sort(byWeight).slice(0, MAX_LISTED));
    unlisted += group.length - worst.size;
    const own = group
      .filter((finding) => worst.has(finding))
      .map((finding, i) => present(finding, `f${findings.length + i + 1}`));
    findings.push(...own);
    const all = (key: 'identities' | 'addresses' | 'resources') =>
      [...new Set(own.flatMap((finding) => finding[key]))].slice(0, MAX_NAMES);
    return {
      id: `i${index + 1}`,
      ...assessment,
      identities: all('identities'),
      addresses: all('addresses'),
      resources: all('resources'),
      findings: own.map(({ id }) => id),
    };
  });
  return { findings, incidents, left: groups.length - incidents.length, unlisted };
}

const scanTool = ({ monitoring, audit }: SecuritySources) =>
  defineTool({
    name: 'security.scan',
    description:
      'Reads sign-in and access logs and the audit log, and looks for known patterns of attack.',
    version: '3',
    permission: 'audit:read',
    risk: 'low',
    effect: 'reads',
    repeatable: true,
    maxPerMinute: 10,
    timeoutMs: 5 * 60_000,
    maxOutputBytes: 900_000,
    input: z.object({ window: span, streams: z.string(), importance }),
    output: z.object({
      sources: z.array(source),
      findings: z.array(securityFinding),
      incidents: z.array(incident),
      /** Less severe incidents that did not fit. */
      left: z.number(),
      /** Less severe findings of the incidents that are listed. */
      unlisted: z.number(),
    }),
    target: () => 'sign-in logs and the audit log',
    async execute({ window, streams, importance: weight }, context) {
      const read = await Promise.all([
        readLogs(monitoring, window, streams, context),
        readAudit(audit, window, context),
      ]);
      const events = read.flatMap((item) => item.events);
      return {
        sources: read.map((item) => item.source),
        ...analyse(events, window.start, weight),
      };
    },
  });

const input = z.object({
  description: z
    .string()
    .trim()
    .min(5)
    .max(2_000)
    .default('Routine check of sign-ins and permissions')
    .meta({
      title: 'What to look into',
      description:
        'Sent to the model provider with what was found. Names and addresses from the logs are not sent.',
    }),
  hours: z.number().int().min(1).max(168).default(24).meta({
    title: 'Hours to examine',
    description: 'The same time before that, and at least a day, shows what is usual.',
  }),
  importance: importance.default('normal').meta({
    title: 'How important the systems are',
    description: 'Raises or lowers the severity.',
  }),
  streams: z
    .string()
    .trim()
    .max(300)
    .refine((value) => value === '' || STREAMS.test(value), 'Write it as label=value')
    .default('')
    .meta({
      title: 'Only these logs',
      description: 'A Loki label, such as app=sshd. Left empty, all logs are searched.',
    }),
  endSessionsOf: z
    .union([z.literal(''), z.email().max(254)], { error: 'Must be an email address' })
    .default('')
    .meta({
      title: 'Member whose sessions to end',
      description:
        'Optional. The email of a member of this workspace. Nothing is examined then. An owner or admin has to approve it, and this agent has to be in the mode Controlled. The member has to sign in again for this workspace.',
    }),
  model: z.string().max(100).default('anthropic/claude-sonnet-5-6').meta({ title: 'Model' }),
});

const state = z.object({
  input,
  window: span,
  sources: z.array(source),
  findings: z.array(securityFinding),
  incidents: z.array(incident),
  /** Before and after sessions were ended. */
  before: memberSessions.optional(),
  endedAt: z.string().optional(),
  unknowns: z.array(z.string()),
});

const explanation = z.object({
  summary: z.string(),
  incidents: z.array(
    z.object({
      id: z.string(),
      explanation: z.string(),
      harmlessExplanation: z.string(),
      containment: z.array(z.string()),
      recovery: z.array(z.string()),
    }),
  ),
  followUps: z.array(z.string()),
});

const SYSTEM = `You are one step of a defensive security review, working like an experienced analyst. \
Code has already read the logs, found patterns, joined them into incidents and set their severity. You \
explain them to the people who run these systems.

People, addresses and resources are numbered, such as identity-1. Use these numbers in your text; they \
are replaced by the real names later. You see no log lines. Do not guess at what is not given.

- "summary": two to four sentences on what matters most.
- For each incident, with its id:
  - "explanation": what probably happened, in order, and what it could mean.
  - "harmlessExplanation": the most likely innocent reason, and what would confirm it.
  - "containment": steps a person should consider now, the safest and most reversible first. Nobody \
carries them out automatically.
  - "recovery": steps after that.
- "followUps": work that would prevent this or show it sooner.
Do not state a severity of your own. Do not describe how to attack anything.`;

/** Attackers choose the names they try. A sentence as a name must not end up inside our own text. */
const ORDINARY = /^[\w.@+:/\\$-]{1,80}$/;

/** Swaps names for numbers and back, so that the model reads neither personal data nor hostile text. */
export function createAliases() {
  const names: Record<string, string[]> = { identity: [], address: [], resource: [] };
  return {
    hide: (kind: 'identity' | 'address' | 'resource', name: string) => {
      const list = names[kind]!;
      if (!list.includes(name)) list.push(name);
      return `${kind}-${list.indexOf(name) + 1}`;
    },
    show: (text: string) =>
      text.replace(
        /\b(identity|address|resource)-(\d+)\b/g,
        (alias, kind: string, number: string) => {
          const name = names[kind]![Number(number) - 1];
          if (name === undefined) return alias;
          return ORDINARY.test(name) ? name : `[${kind} with an unusual name, see the evidence]`;
        },
      ),
  };
}

const pastReview = z.object({
  executionId: z.uuid(),
  /** The time that was examined. */
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  incidents: z.array(securityIncident.pick({ title: true, identities: true, addresses: true })),
});
export type PastReview = z.output<typeof pastReview>;
/** Finished reviews of the same workspace, the latest first, or a ToolError. */
export type PastReviews = (max: number, context: MonitoringContext) => Promise<PastReview[]>;
const PAST = 50;
const SHOWN = 3;

/** Earlier reviews in which one of these identities or addresses stood out. That proves no connection. */
export function seenBefore(
  { identities, addresses }: Pick<SecurityIncident, 'identities' | 'addresses'>,
  start: number,
  past: PastReview[],
): NonNullable<SecurityIncident['earlier']> {
  const own = new Set([...identities, ...addresses]);
  return past
    .filter(({ to }) => Date.parse(to) / 1000 <= start)
    .flatMap(({ executionId, from, incidents }) =>
      incidents.flatMap(({ title, identities: names, addresses: places }) => {
        const shared = [...names, ...places].filter((name) => own.has(name));
        return shared.length ? [{ executionId, at: from, title, shared }] : [];
      }),
    )
    .slice(0, SHOWN);
}

const LIMITS_OF_VIEW =
  'Cloud audit logs, endpoint data and vulnerability reports were not looked at: they cannot be connected yet.';

const noSessions = notConfigured('Sessions cannot be ended here');
const missing: SecuritySources = {
  monitoring: noMonitoring,
  audit: notConfigured('No audit log is set up here'),
  past: notConfigured('Earlier reports cannot be read here'),
  sessions: { find: noSessions, end: noSessions },
};

/** The report when sessions were to be ended. Nothing was examined, and it says so. */
function contained(
  { input: { description, endSessionsOf: member } }: z.output<typeof state>,
  result: Pick<NonNullable<SecurityReport['containment']>, 'outcome' | 'text' | 'at'>,
) {
  const now = new Date().toISOString();
  const heading = {
    done: `The sessions of ${member} in this workspace were ended.`,
    not_verified: `The sessions of ${member} should have ended, but that is not certain.`,
    not_done: `No session of ${member} was ended.`,
  }[result.outcome];
  return {
    done: {
      description,
      window: { from: now, to: now, baselineFrom: now },
      summary: `${heading} ${result.text}`,
      sources: [],
      incidents: [],
      findings: [],
      containment: { member, ...result, notCovered: NOT_COVERED },
      unknowns: [],
      followUps: [],
    },
  };
}

export function createSecurityAgent(adapters: Partial<SecuritySources> = {}) {
  const sources = { ...missing, ...adapters };
  const scan = scanTool(sources);
  const { find, end } = containmentTools(sources.sessions);
  const recent = defineTool({
    name: 'reviews.recent',
    description: 'Lists who and what stood out in the latest reviews of this workspace.',
    version: '1',
    permission: 'audit:read',
    risk: 'low',
    effect: 'reads',
    repeatable: true,
    maxPerMinute: 60,
    timeoutMs: 15_000,
    maxOutputBytes: 1_000_000,
    input: z.object({}),
    output: z.object({ reviews: z.array(pastReview) }),
    target: () => 'earlier reviews',
    execute: async (_, context) => ({ reviews: await sources.past(PAST, context) }),
  });

  return defineAgent({
    id: 'security-analyst',
    version: '5',
    name: 'Security Analyst',
    description:
      'Looks for signs of an attack in your sign-in logs and this workspace’s audit log, rates them and says what to do. It can end the sessions of a member after approval.',
    isFor: [
      'Guessed passwords, taken-over accounts, new rights and removed safeguards',
      'Joining what belongs together into one incident, rated by fixed rules',
      'Pointing out who or what already stood out in an earlier review',
      'Defensive steps for a person to take',
      'Ending the sessions of a member you name in this workspace, after approval',
    ],
    isNotFor: [
      'Proving that an attack happened. It finds signs',
      'Deciding by itself who to sign out, and blocking or changing anyone in other ways',
      'Attacking or scanning systems',
      'Known vulnerabilities, network traffic and cloud accounts',
    ],
    data: { readsPrivate: true, asksOutside: false },
    input,
    state,
    output: securityReport,
    tools: [scan, recent, find, end],
    // Its reports hold what only these roles may read in the audit log.
    readPermission: 'audit:read',
    limits: { maxSteps: 4, maxToolCalls: 3, maxTokens: 100_000 },
    start(parsed) {
      const to = Math.ceil(Date.now() / 1000);
      const start = to - parsed.hours * HOUR;
      const from = start - Math.max(24, parsed.hours) * HOUR;
      return {
        next: parsed.endSessionsOf ? 'findSessions' : 'scan',
        state: {
          input: parsed,
          window: { from, start, to },
          sources: [],
          findings: [],
          incidents: [],
          unknowns: [],
        },
      };
    },
    steps: {
      async findSessions({ state, call }) {
        const before = await call(find, { email: state.input.endSessionsOf });
        const obstacle = before.isProtected
          ? 'Only an owner may end the sessions of an owner.'
          : before.open === 0
            ? 'They have no open session in this workspace.'
            : undefined;
        if (obstacle) return contained(state, { outcome: 'not_done', at: null, text: obstacle });
        return { next: 'endSessions', state: { ...state, before } };
      },

      async endSessions({ state, call }) {
        const { userId, open } = state.before!;
        const { endSessionsOf: email, description } = state.input;
        try {
          const { at } = await call(
            end,
            { userId, email },
            {
              reason: `The person who started this run asked for it: ${description}`,
              impact: `${open} open ${open === 1 ? 'session ends' : 'sessions end'} for this workspace. They can sign in again. ${NOT_COVERED[0]}`,
            },
          );
          return { next: 'checkSessions', state: { ...state, endedAt: at } };
        } catch (error) {
          return contained(state, { outcome: 'not_done', at: null, text: `${messageOf(error)}.` });
        }
      },

      async checkSessions({ state, call }) {
        const now = await call(find, { email: state.input.endSessionsOf });
        return contained(state, judgeEnd(state.endedAt!, state.before!, now));
      },

      async scan({ state, call }) {
        const { window } = state;
        const { streams, importance: weight } = state.input;
        const result = await call(scan, { window, streams, importance: weight });
        if (result.sources.every((item) => item.state === 'unavailable')) {
          const notes = result.sources.map(({ name, note }) => `${name}: ${note}`);
          throw new RunError('NOTHING_READABLE', notes.join(' '));
        }
        const unknowns = [
          ...result.sources
            .filter((item) => item.state !== 'read')
            .map(({ name, note }) => `${name}: ${note}`),
          ...(result.left ? [`${result.left} less severe incidents are not listed.`] : []),
          ...(result.unlisted
            ? [`${result.unlisted} less severe findings of these incidents are not listed.`]
            : []),
          LIMITS_OF_VIEW,
        ];
        const { sources: read, findings } = result;
        let { incidents } = result;
        if (incidents.length) {
          try {
            const { reviews } = await call(recent, {});
            incidents = incidents.map((item) => ({
              ...item,
              earlier: seenBefore(item, window.start, reviews),
            }));
          } catch (error) {
            unknowns.push(`Earlier reviews could not be compared: ${messageOf(error)}.`);
          }
        }
        return {
          next: 'explain',
          state: { ...state, sources: read, findings, incidents, unknowns },
        };
      },

      async explain({ state, generate }) {
        const { window, findings, incidents } = state;
        const unknowns = [...state.unknowns];
        const base = {
          description: state.input.description,
          window: { from: iso(window.start), to: iso(window.to), baselineFrom: iso(window.from) },
          sources: state.sources,
          findings,
          unknowns,
        };
        // Nothing to explain, and the model must not invent something.
        if (incidents.length === 0) {
          const summary =
            'None of the known patterns was found in what could be read. That does not prove that nothing happened.';
          return { done: { ...base, summary, incidents: [], followUps: [] } };
        }
        const aliases = createAliases();
        const byId = new Map(findings.map((finding) => [finding.id, finding]));
        const material = {
          request: state.input.description,
          incidents: incidents.map((item) => ({
            id: item.id,
            severity: item.severity,
            evidence: item.evidence,
            findings: item.findings.map((id) => {
              const { kind, text, from, to, count, identities, addresses, resources } =
                byId.get(id)!;
              return {
                pattern: TITLES[kind],
                what: text,
                from,
                to,
                events: count,
                identities: identities.map((name) => aliases.hide('identity', name)),
                addresses: addresses.map((name) => aliases.hide('address', name)),
                resources: resources.map((name) => aliases.hide('resource', name)),
              };
            }),
          })),
          notCovered: unknowns,
        };
        const request = {
          model: state.input.model,
          system: SYSTEM,
          messages: [{ role: 'user' as const, content: JSON.stringify(material) }],
          schema: explanation,
        };
        const { written, unexplained } = await explain(generate, request, (answer) =>
          incidents.filter(
            ({ id }) => !answer.incidents.find((item) => item.id === id)?.explanation,
          ),
        );
        for (const { title } of unexplained) {
          unknowns.push(`The model did not explain this incident: ${title}.`);
        }
        const show = (texts: string[]) => texts.slice(0, 10).map(aliases.show);
        const explained = incidents.map((item): SecurityIncident => {
          const own = written.incidents.find(({ id }) => id === item.id);
          return {
            ...item,
            explanation: aliases.show(own?.explanation ?? ''),
            harmlessExplanation: aliases.show(own?.harmlessExplanation ?? ''),
            containment: show(own?.containment ?? []),
            recovery: show(own?.recovery ?? []),
          };
        });
        return {
          done: {
            ...base,
            summary: aliases.show(written.summary),
            incidents: explained,
            followUps: show(written.followUps),
          },
        };
      },
    },
  });
}
