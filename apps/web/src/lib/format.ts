import type { ExecutionStatus, Role } from '@platform/contracts';

export const STATUS_LABEL: Record<ExecutionStatus, string> = {
  QUEUED: 'Queued',
  RUNNING: 'Running',
  WAITING_FOR_APPROVAL: 'Waiting for approval',
  WAITING_FOR_AGENT: 'Waiting for another agent',
  COMPLETED: 'Finished',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  TIMED_OUT: 'Out of time',
};

export const ROLE_LABEL: Record<Role, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  ENGINEER: 'Engineer',
  SECURITY_ANALYST: 'Security analyst',
  VIEWER: 'Viewer',
};

const ACTIVE: ExecutionStatus[] = [
  'QUEUED',
  'RUNNING',
  'WAITING_FOR_APPROVAL',
  'WAITING_FOR_AGENT',
];
export const isActive = (status: ExecutionStatus) => ACTIVE.includes(status);

export function duration(ms: number): string {
  if (ms < 1_000) return `${Math.max(0, Math.round(ms))} ms`;
  const seconds = Math.floor(ms / 1_000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} days`;
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const when = (iso: string) => dateTime.format(new Date(iso));

const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });
export const timeOf = (iso: string) => clock.format(new Date(iso));

const date = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
/** For a day such as 2026-01-31, which stays that day wherever the reader is. */
export const dayLabel = (day: string) => date.format(new Date(day));

export const counted = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

export const dollars = (value: number | null) =>
  value === null ? 'Cost unknown' : `$${value.toFixed(value !== 0 && value < 0.01 ? 4 : 2)}`;

/** Only paths on this site: a full URL here would let a link send people elsewhere after sign-in. */
export const safePath = (path: string | null) => (path && /^\/(?![/\\])/.test(path) ? path : '/');

/** A rough name for a browser, from what it says about itself. Null when it says nothing known. */
export function deviceName(userAgent: string | null): string | null {
  const find = (names: [RegExp, string][]) =>
    names.find(([pattern]) => userAgent && pattern.test(userAgent))?.[1];
  // Order matters: Edge also calls itself Chrome, Chrome also calls itself Safari.
  const browser = find([
    [/Edg/, 'Edge'],
    [/Firefox|FxiOS/, 'Firefox'],
    [/Chrome|CriOS/, 'Chrome'],
    [/Safari/, 'Safari'],
  ]);
  const system = find([
    [/iPhone|iPad/, 'iOS'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Mac OS/, 'macOS'],
    [/Linux/, 'Linux'],
  ]);
  return browser && system ? `${browser} on ${system}` : (browser ?? system ?? null);
}
