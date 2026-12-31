import type { Grade } from '@platform/contracts';
import type { Passage } from './passages.ts';
import { standsIn } from './plan.ts';

/** How certain a report is of its own sentences. Code reads it from the place where a sentence stands. */

const WEAKEST_FIRST: Grade[] = ['conflicting', 'unverified', 'probable', 'verified'];
export const weakest = (grades: Grade[]): Grade =>
  WEAKEST_FIRST.find((grade) => grades.includes(grade)) ?? 'unverified';

type Path = [field: string, ...rest: string[]];
type Rule = (path: Path, report: Record<string, unknown>) => Grade;

const ofCause: Record<string, Grade> = { strong: 'probable', weak: 'unverified' };
const ofClaim: Record<string, Grade> = {
  corroborated: 'verified',
  single_source: 'probable',
  disputed: 'conflicting',
};
const list = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);

/**
 * `verified` is what code measured, counted or read. What a model concluded from it is `probable` at
 * best. Whatever has no rule here is `unverified`, so a new field or agent never looks too certain.
 */
const RULES: Record<string, Rule> = {
  'incident-response': ([field, index], { causes }) => {
    const gradeOf = ({ strength }: Record<string, unknown>) =>
      ofCause[String(strength)] ?? 'unverified';
    if (field === 'evidence' || field === 'timeline') return 'verified';
    if (field === 'causes') return gradeOf(list(causes)[Number(index)] ?? {});
    // The summary says what the causes say, and nothing in it tells which of them.
    return field === 'summary' ? weakest(list(causes).map(gradeOf)) : 'unverified';
  },
  'deep-research': (path, report) => {
    const claims = list(report.claims);
    const gradeOf = (claim?: Record<string, unknown>) =>
      claim?.quoted === false ? 'unverified' : (ofClaim[String(claim?.status)] ?? 'unverified');
    if (path[0] === 'claims') return gradeOf(claims[Number(path[1])]);
    if (path[0] === 'disputes') return 'conflicting';
    if (path[0] !== 'answer' && path[0] !== 'sections') return 'unverified';
    // A paragraph is as certain as the claims it names.
    let paragraph: unknown = report;
    for (const key of path.slice(0, -1)) paragraph = (paragraph as Record<string, unknown>)[key];
    const { claims: named } = paragraph as { claims?: unknown };
    const ids = Array.isArray(named) ? named : [];
    return weakest(ids.map((id) => gradeOf(claims.find((claim) => claim.id === id))));
  },
  devops: ([field, second, , fourth]) => {
    if (field === 'cluster') {
      const isJudged = ['likelyCause', 'fix', 'confirm'].includes(fourth ?? '');
      return second === 'problems' && isJudged ? 'unverified' : 'verified';
    }
    if (field === 'plan') return second === 'advice' ? 'unverified' : 'verified';
    return field === 'since' || field === 'rollout' ? 'verified' : 'unverified';
  },
  'software-engineering': ([field]) => {
    const isRead = ['patch', 'before', 'after', 'warnings', 'dependencies', 'untested'];
    if (isRead.includes(field)) return 'verified';
    return field === 'findings' ? 'probable' : 'unverified';
  },
  'architecture-review': ([field]) => {
    if (field === 'structure' || field === 'diagram') return 'verified';
    return field === 'findings' ? 'probable' : 'unverified';
  },
};

/** Every place in a report where the passage stands. */
function* placesOf(value: unknown, quote: string, path: string[] = []): Generator<string[]> {
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) yield* placesOf(item, quote, [...path, key]);
  } else if (standsIn(value, quote)) yield path;
}

/** The grade of a passage. Where its text stands more than once, the most careful place counts. */
export function gradeOf(agentId: string, report: unknown, { path, text }: Passage): Grade {
  const rule = Object.hasOwn(RULES, agentId) ? RULES[agentId]! : () => 'unverified' as const;
  const places = [path, ...placesOf(report, text)].filter(({ length }) => length > 0) as Path[];
  return weakest(places.map((path) => rule(path, report as Record<string, unknown>)));
}

const MAX_CAUTIONS = 10;

/** What the reports themselves call a guess or disputed. Said by code, so that no summary can hide it. */
export function cautionsOf(parts: { agentName: string; report: unknown }[]): string[] {
  return parts
    .flatMap(({ agentName, report }) => {
      const { causes, claims } = (report ?? {}) as Record<string, unknown>;
      return [
        ...list(causes)
          .filter(({ strength }) => strength === 'weak')
          .map(({ statement }) => `${agentName} calls this a weak guess: ${String(statement)}`),
        ...list(claims)
          .filter(({ status }) => status === 'disputed')
          .map(({ statement }) => `${agentName} found sources against this: ${String(statement)}`),
      ];
    })
    .slice(0, MAX_CAUTIONS);
}
