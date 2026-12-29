import type { SecurityFinding, SecurityIncident, Severity } from '@platform/contracts';
import ipaddr from 'ipaddr.js';
import type { SecurityEvent } from './security-events.ts';

/** Known patterns, found by counting. No model takes part, so nothing in a log can talk it round. */

type Kind = SecurityFinding['kind'];
export interface Finding {
  kind: Kind;
  events: SecurityEvent[];
  identities: string[];
  addresses: string[];
  resources: string[];
  text: string;
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const GUESSES = 10;
const GUESS_WINDOW = 10 * MINUTE;
const SPRAYED = 5;
const FAILURES_BEFORE_SUCCESS = 5;
const DENIALS = 10;
/** Trouble that was just as frequent before is a broken job, not an attack that began now. */
const TIMES_MORE = 3;

const unique = (values: (string | null)[]) => [
  ...new Set(values.filter((value) => value !== null)),
];
function groupBy<T>(items: T[], keyOf: (item: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
/** The most events that lie within `length` seconds of each other. */
export function busiest(events: SecurityEvent[], length: number): SecurityEvent[] {
  let best: [number, number] = [0, 0];
  for (let start = 0, end = 0; end < events.length; end++) {
    while (events[end]!.time - events[start]!.time > length) start++;
    if (end + 1 - start > best[1] - best[0]) best = [start, end + 1];
  }
  return events.slice(...best);
}

export function detect(all: SecurityEvent[], begin: number): Finding[] {
  const events = [...all].sort((a, b) => a.time - b.time);
  const old = events.filter(({ time }) => time < begin);
  const recent = events.filter(({ time }) => time >= begin);
  const is =
    (category: SecurityEvent['category'], outcome: SecurityEvent['outcome']) =>
    (event: SecurityEvent) =>
      event.category === category && event.outcome === outcome;
  const failures = recent.filter(is('sign_in', 'failure'));
  const successes = recent.filter(is('sign_in', 'success'));
  const oldFailures = old.filter(is('sign_in', 'failure'));
  const oldSuccesses = old.filter(is('sign_in', 'success'));
  const pairOf = ({ identity, address }: SecurityEvent) => JSON.stringify([identity, address]);
  const usual = new Set(oldSuccesses.map(pairOf));
  const knownIdentities = new Set(oldSuccesses.map(({ identity }) => identity));

  const found: Finding[] = [];
  const add = (kind: Kind, behind: SecurityEvent[], text: string) =>
    found.push({
      kind,
      events: behind,
      identities: unique(behind.map(({ identity }) => identity)),
      addresses: unique(behind.map(({ address }) => address)),
      resources: unique(behind.map(({ resource }) => resource)),
      text,
    });

  const sprayers = new Set<string>();
  for (const [address, tries] of groupBy(failures, (event) => event.address)) {
    const identities = unique(busiest(tries, HOUR).map(({ identity }) => identity));
    const before = oldFailures.filter((event) => event.address === address).length;
    // An office shares one address, and people there mostly get in.
    const passed = successes.filter((event) => event.address === address).length;
    const isOffice = passed > tries.length || oldSuccesses.some((e) => e.address === address);
    if (identities.length < SPRAYED || tries.length < TIMES_MORE * before || isOffice) continue;
    sprayers.add(address);
    add(
      'password_spraying',
      tries,
      `${tries.length} failed sign-ins for ${identities.length} different identities from one address`,
    );
  }
  for (const [identity, tries] of groupBy(failures, (event) => event.identity)) {
    const burst = busiest(tries, GUESS_WINDOW);
    const before = oldFailures.filter((event) => event.identity === identity).length;
    if (burst.length < GUESSES || tries.length < TIMES_MORE * before) continue;
    add(
      'password_guessing',
      tries,
      `${tries.length} failed sign-ins for one identity, up to ${burst.length} within ten minutes`,
    );
  }
  const seen = new Set<string>();
  for (const success of successes) {
    const { identity, address, time } = success;
    const key = pairOf(success);
    if (!identity || !address || usual.has(key) || seen.has(key)) continue;
    seen.add(key);
    const earlier = failures.filter(
      (event) => event.address === address && event.time <= time && time - event.time <= 24 * HOUR,
    );
    const own = earlier.filter((event) => event.identity === identity);
    if (own.length >= FAILURES_BEFORE_SUCCESS || sprayers.has(address)) {
      add(
        'sign_in_after_failures',
        [...(own.length ? own : earlier), success],
        `A sign-in succeeded from an address that had failed ${earlier.length} times before and was not used in the earlier period`,
      );
    } else if (knownIdentities.has(identity)) {
      add('new_address', [success], 'A sign-in from an address this identity had not used before');
    }
  }
  for (const [, grants] of groupBy(
    recent.filter(is('privilege', 'success')),
    ({ identity, resource }) => JSON.stringify([identity, resource]),
  )) {
    add(
      'privilege_granted',
      grants,
      grants[0]!.source === 'audit'
        ? grants[0]!.text
        : 'More rights were given to someone or something',
    );
  }
  for (const [identity, commands] of groupBy(
    recent.filter(is('admin_command', 'success')),
    (event) => event.identity,
  )) {
    if (old.some((event) => event.category === 'admin_command' && event.identity === identity)) {
      continue;
    }
    add(
      'first_admin_command',
      commands,
      `Administrator commands (${commands.length}) by an identity that ran none in the earlier period`,
    );
  }
  for (const [identity, denials] of groupBy(
    recent.filter(({ category }) => category === 'denied'),
    (event) => event.identity ?? event.address,
  )) {
    const burst = busiest(denials, HOUR);
    const before = old.filter(
      (event) => event.category === 'denied' && (event.identity ?? event.address) === identity,
    ).length;
    if (burst.length < DENIALS || denials.length < TIMES_MORE * before) continue;
    add(
      'repeated_denials',
      denials,
      `${denials.length} requests were refused, up to ${burst.length} within an hour`,
    );
  }
  const whose = (event: SecurityEvent) => event.identity ?? event.address;
  const earlierOf = (category: SecurityEvent['category'], keyOf: typeof whose, key: string) =>
    old.filter((event) => event.category === category && keyOf(event) === key).length;
  for (const [key, uses] of groupBy(
    recent.filter(({ category }) => category === 'token_reuse'),
    whose,
  )) {
    // An app that asks twice at once does this every day.
    if (uses.length < TIMES_MORE * earlierOf('token_reuse', whose, key)) continue;
    add(
      'token_reused',
      uses,
      `A token that had been used up or taken back was presented again, ${uses.length} times`,
    );
  }
  const from = ({ address }: SecurityEvent) => address;
  for (const [address, tries] of groupBy(
    recent.filter(({ category }) => category === 'token_invalid'),
    from,
  )) {
    const burst = busiest(tries, GUESS_WINDOW);
    if (
      burst.length < GUESSES ||
      tries.length < TIMES_MORE * earlierOf('token_invalid', from, address)
    ) {
      continue;
    }
    add(
      'token_guessing',
      tries,
      `${tries.length} invalid tokens from one address, up to ${burst.length} within ten minutes`,
    );
  }
  for (const change of recent.filter(({ category }) => category === 'protection')) {
    add('protection_weakened', [change], change.text);
  }
  return found;
}

/** Findings about the same identity or address belong together. */
export function correlate(findings: Finding[]): Finding[][] {
  const groups: { keys: Set<string>; findings: Finding[] }[] = [];
  for (const finding of findings) {
    const keys = new Set([
      ...finding.identities.map((name) => `identity ${name}`),
      ...finding.addresses.map((name) => `address ${name}`),
    ]);
    const joined = groups.filter((group) => [...keys].some((key) => group.keys.has(key)));
    for (const group of joined) {
      groups.splice(groups.indexOf(group), 1);
      for (const key of group.keys) keys.add(key);
    }
    groups.push({ keys, findings: [...joined.flatMap((group) => group.findings), finding] });
  }
  const start = ({ events }: Finding) => events[0]!.time;
  return groups.map((group) => group.findings.sort((a, b) => start(a) - start(b)));
}

/** The scoring model. It is documented in docs/architecture.md; change both together. */
const POINTS: Record<Kind, number> = {
  sign_in_after_failures: 65,
  token_reused: 45,
  password_spraying: 40,
  protection_weakened: 35,
  privilege_granted: 30,
  password_guessing: 30,
  token_guessing: 30,
  repeated_denials: 30,
  first_admin_command: 25,
  new_address: 20,
};
/** Sorts the most severe kind first. */
export const byWeight = (a: Finding, b: Finding) => POINTS[b.kind] - POINTS[a.kind];
export const TITLES: Record<Kind, string> = {
  sign_in_after_failures: 'Sign-in after many failures',
  password_spraying: 'One address tried many identities',
  protection_weakened: 'A safeguard was removed',
  privilege_granted: 'Rights were given',
  token_reused: 'A token was used again',
  token_guessing: 'Many invalid tokens from one address',
  password_guessing: 'Many failed sign-ins for one identity',
  repeated_denials: 'Many refused requests',
  first_admin_command: 'First administrator commands',
  new_address: 'Sign-in from a new address',
};
export type Importance = 'low' | 'normal' | 'high';
const IMPORTANCE: Record<Importance, number> = { low: -10, normal: 0, high: 15 };

const isPublic = (address: string) => ipaddr.process(address).range() === 'unicast';

export function assess(
  findings: Finding[],
  importance: Importance,
): Pick<SecurityIncident, 'title' | 'severity' | 'score' | 'factors' | 'evidence'> {
  const kinds = [...new Set(findings.map(({ kind }) => kind))].sort(
    (a, b) => POINTS[b] - POINTS[a],
  );
  const [worst, ...others] = kinds;
  const factors = [{ reason: TITLES[worst!], points: POINTS[worst!] }];
  for (const kind of others.slice(0, 3)) {
    factors.push({ reason: `Together with: ${TITLES[kind].toLowerCase()}`, points: 10 });
  }
  const gotIn = findings.filter(
    ({ kind }) => kind === 'sign_in_after_failures' || kind === 'new_address',
  );
  if (gotIn.some(({ addresses }) => addresses.some(isPublic))) {
    factors.push({ reason: 'Someone got in from the public internet', points: 10 });
  }
  if (importance !== 'normal') {
    const reason = `The systems were said to be of ${importance} importance`;
    factors.push({ reason, points: IMPORTANCE[importance] });
  }
  const sum = factors.reduce((total, { points }) => total + points, 0);
  const score = Math.max(0, Math.min(100, sum));
  return {
    title: TITLES[worst!],
    score,
    severity: severityOf(score),
    factors,
    evidence: kinds.length > 1 ? 'strong' : 'weak',
  };
}

const severityOf = (score: number): Severity =>
  score >= 85 ? 'critical' : score >= 60 ? 'high' : score >= 35 ? 'medium' : 'low';
