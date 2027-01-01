import type {
  accountDetail,
  alertKey,
  alertOverview,
  agentSummary,
  approval,
  AuditCheck,
  auditEntry,
  execution,
  executionDetail,
  integration,
  integrationCheck,
  invitation,
  member,
  PerformanceSummary,
  usageSummary,
  workspace,
} from '@platform/contracts';
import type { z } from 'zod';

export type Account = z.infer<typeof accountDetail>;
export type Agent = z.infer<typeof agentSummary>;
export type AlertKey = z.infer<typeof alertKey>;
export type AlertOverview = z.infer<typeof alertOverview>;
export type Approval = z.infer<typeof approval>;
export type { AuditCheck, PerformanceSummary };
export type AuditEntry = z.infer<typeof auditEntry>;
export type UsageSummary = z.infer<typeof usageSummary>;
export type Execution = z.infer<typeof execution>;
export type ExecutionDetail = z.infer<typeof executionDetail>;
export type Integration = z.infer<typeof integration>;
export type IntegrationCheck = z.infer<typeof integrationCheck>;
export type Invitation = z.infer<typeof invitation>;
export type Member = z.infer<typeof member>;
export type Workspace = z.infer<typeof workspace>;
export interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Asking again helps only if the server was unwell. One that is starting needs up to a minute, which
 * six pauses cover, because each is twice as long as the one before.
 */
export const askAgain = (count: number, error: unknown) =>
  error instanceof ApiError &&
  (error.status === 0 || error.status >= 500) &&
  count < (error.code === 'NO_ANSWER' ? 6 : 2);

/** The root layout writes the origin into the page. */
export const apiUrl = (path: string) =>
  `${document.documentElement.dataset.apiOrigin}/api/v1${path}`;

export async function api<T = void>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      method,
      credentials: 'include',
      headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'The server cannot be reached. Check your connection.');
  }
  const text = await response.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    // Not our API: a proxy or the host answered in its place, for example while the server starts.
    throw response.status >= 500
      ? new ApiError(
          response.status,
          'NO_ANSWER',
          'The server is not ready. It may be starting. Try again in a minute.',
        )
      : new ApiError(
          response.status,
          'WRONG_ANSWER',
          'This site asks for its data at a wrong address. Its operator has to correct API_ORIGIN.',
        );
  }
  if (response.ok) return json as T;
  // Our routes wrap the error; the auth library's do not.
  const failure = json as { error?: { code: string; message: string } } & {
    code?: string;
    message?: string;
  };
  const { code = 'UNKNOWN', message = 'Something went wrong' } = failure.error ?? failure;
  throw new ApiError(response.status, code, message);
}

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong';
