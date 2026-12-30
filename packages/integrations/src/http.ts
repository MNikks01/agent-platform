import { ToolError } from '@platform/agent-runtime';
import type { IntegrationKind } from '@platform/contracts';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { Connection } from './connections.ts';
import { guardedRequest, readBody } from './guarded-request.ts';
import { isPublicAddress } from './networks.ts';

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 10_000_000;
const RETRY_AFTER_MS = 500;
/** After this many failures in a row, a system is left alone for a while. */
const FAILURES_TO_OPEN = 5;
const OPEN_MS = 30_000;

const NAMES: Record<IntegrationKind, string> = {
  prometheus: 'Prometheus',
  loki: 'Loki',
  kubernetes: 'Kubernetes',
  kubernetes_changes: 'Kubernetes',
  github: 'GitHub',
};

/** Kept in memory, so each process finds out for itself. */
const breakers = new Map<string, { failures: number; openUntil: number }>();

function authorization(credential: Connection['credential']): Record<string, string> {
  switch (credential.type) {
    case 'none':
      return {};
    case 'basic': {
      const pair = `${credential.username}:${credential.password}`;
      return { authorization: `Basic ${Buffer.from(pair).toString('base64')}` };
    }
    case 'bearer':
      return { authorization: `Bearer ${credential.token}` };
    case 'github_app':
      // Its private key signs, and is never sent. See github.ts.
      throw new Error('A GitHub App does not sign in this way');
  }
}

export interface SystemRequest {
  kind: IntegrationKind;
  workspaceId: string;
  connection: Connection;
  path: string;
  parameters: Record<string, string>;
  isInternal: (address: string) => boolean;
  signal: AbortSignal;
  /** A merge patch for one object of Kubernetes. Without it, the request only reads. */
  patch?: string;
}

const envelope = z.object({ status: z.literal('success'), data: z.unknown() });

/** Trouble on the other side that may pass, unlike an answer we do not like. */
class PassingError extends ToolError {}

/**
 * Sends one change, and never a second time. A ToolError means that it was refused. Any other error
 * means that nobody knows whether it was made.
 */
export async function sendChange(request: SystemRequest & { patch: string }): Promise<void> {
  try {
    await send(request, NAMES[request.kind]);
  } catch (error) {
    if (!(error instanceof PassingError)) throw error;
    throw new Error(`Nobody knows whether the change was made: ${error.message}`, { cause: error });
  }
}

/**
 * Sends one read to a workspace's own system. Every failure is a ToolError that never quotes the
 * credential or the answer.
 */
export async function readBytes(request: SystemRequest): Promise<Buffer> {
  const { kind, workspaceId, connection, signal } = request;
  const name = NAMES[kind];
  const key = JSON.stringify([workspaceId, kind, connection.url]);
  const isOpen = () => (breakers.get(key)?.openUntil ?? 0) > Date.now();
  if (isOpen()) {
    throw new ToolError(
      'SYSTEM_UNAVAILABLE',
      `${name} failed several times, so it is left alone for now`,
    );
  }
  const attempt = async () => {
    try {
      const body = await send(request, name);
      breakers.delete(key);
      return body;
    } catch (error) {
      if (error instanceof PassingError) {
        // Read again: calls made at the same time count together.
        const failures = (breakers.get(key)?.failures ?? 0) + 1;
        const openUntil = failures >= FAILURES_TO_OPEN ? Date.now() + OPEN_MS : 0;
        breakers.set(key, { failures, openUntil });
      }
      throw error;
    }
  };
  // These are reads, so asking again is safe.
  return attempt().catch(async (error: unknown) => {
    if (!(error instanceof PassingError) || isOpen()) throw error;
    await delay(RETRY_AFTER_MS * (1 + Math.random()), undefined, { signal });
    return attempt();
  });
}

export async function readJson<T extends z.ZodType>(
  request: SystemRequest,
  schema: T,
): Promise<z.output<T>> {
  const parsed = schema.safeParse(parseJson(await readBytes(request)));
  if (!parsed.success) {
    throw new ToolError('ANSWER_UNKNOWN', `${NAMES[request.kind]} answered in an unknown form`);
  }
  return parsed.data;
}

/** The `data` of an answer. Prometheus and Loki wrap answers the same way. */
export async function readSystem<T extends z.ZodType>(
  request: SystemRequest,
  data: T,
): Promise<z.output<T>> {
  const answer = await readJson(request, envelope);
  const parsed = data.safeParse(answer.data);
  if (!parsed.success) {
    throw new ToolError('ANSWER_UNKNOWN', `${NAMES[request.kind]} answered in an unknown form`);
  }
  return parsed.data;
}

function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    // The caller reports it: not JSON means not the system we expected.
    return undefined;
  }
}

const isCertificateProblem = (cause: unknown) =>
  cause instanceof Error &&
  'code' in cause &&
  /CERT|SELF_SIGNED|UNABLE_TO|ERR_OSSL/.test(String(cause.code));

async function send(request: SystemRequest, name: string): Promise<Buffer> {
  const { connection, path, parameters, isInternal } = request;
  const { credential } = connection;
  const certificate = credential.type === 'bearer' ? credential.certificate : undefined;
  const url = new URL(`${connection.url}${path}`);
  url.search = new URLSearchParams(parameters).toString();
  // Over plain http anyone on the way could read the credential, so it stays on internal networks.
  const mayBePublic = url.protocol === 'https:' || connection.credential.type === 'none';
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(TIMEOUT_MS)]);
  try {
    const response = await guardedRequest(url, {
      signal,
      ...(certificate && { ca: certificate }),
      headers: {
        accept: 'application/json, */*',
        ...(request.patch && { 'content-type': 'application/strategic-merge-patch+json' }),
        ...authorization(connection.credential),
      },
      ...(request.patch && { method: 'PATCH', body: request.patch }),
      isAllowed: (address) => isInternal(address) || (mayBePublic && isPublicAddress(address)),
    });
    const status = response.statusCode ?? 0;
    if (status === 200) return await readBody(response, MAX_BYTES);
    response.destroy();
    // Kubernetes knows who asks, and says for each kind of object whether they may read it.
    if (status === 403 && request.kind === 'kubernetes') {
      throw new ToolError('NOT_PERMITTED', 'the account in use may not read this');
    }
    if (request.kind === 'kubernetes_changes') {
      if (status === 403)
        throw new ToolError('NOT_PERMITTED', 'the account for restarts may not do this');
      if (status === 404) throw new ToolError('WORKLOAD_NOT_FOUND', 'there is no such workload');
      if (status === 409) throw new ToolError('CONFLICT', 'the workload changed at the same time');
    }
    if (status === 401 || status === 403) {
      throw new ToolError('SIGN_IN_REJECTED', `${name} rejected the sign-in details`);
    }
    if (status === 429 || status >= 500) {
      throw new PassingError('SYSTEM_FAILED', `${name} answered with status ${status}`);
    }
    throw new ToolError(
      'SYSTEM_REFUSED',
      status >= 300 && status < 400
        ? `${name} sends requests to another address, which are not followed`
        : `${name} refused the request with status ${status}`,
    );
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof ToolError) {
      if (error.code === 'ADDRESS_REFUSED') {
        throw new ToolError(
          'ADDRESS_REFUSED',
          `the address of ${name} is not allowed: it is internal, or it would carry sign-in details without https`,
        );
      }
      if (error.code === 'UNREACHABLE' && isCertificateProblem(error.cause)) {
        throw new ToolError(
          'CERTIFICATE_REJECTED',
          `the certificate of ${name} is not trusted, or it is for another name`,
          { cause: error.cause },
        );
      }
      if (error.code === 'UNREACHABLE') {
        throw new PassingError('SYSTEM_UNREACHABLE', `${name} could not be reached`, {
          cause: error.cause,
        });
      }
      throw error;
    }
    // A timeout, or a connection that broke in the middle of an answer.
    const reason = signal.aborted ? 'did not answer in time' : 'broke off its answer';
    throw new PassingError('SYSTEM_UNREACHABLE', `${name} ${reason}`, { cause: error });
  }
}
