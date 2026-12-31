import { hiddenFrom, isFinished, type AgentRegistry } from '@platform/agent-runtime';
import {
  AppError,
  dataOf,
  executionEvent as eventSchema,
  executionParams,
  roleHasPermission,
  type ExecutionEvent,
} from '@platform/contracts';
import { schema, sessionCounts, withContext, type Database } from '@platform/database';
import { CHANGED_CHANNEL } from '@platform/messaging';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Redis } from 'ioredis';
import { EventEmitter, once } from 'node:events';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { tenantOf, type Actor, type Tenant } from '../common/access.ts';

const { agentExecution, executionEvent, session, workspaceMember } = schema;

const BATCH = 200;
/** Also the longest wait if Redis is down, and often enough to keep proxies from closing us. */
const POLL_MS = 5_000;
/** The browser reconnects by itself, and that checks its session again. */
const MAX_STREAM_MS = 10 * 60_000;
const MAX_STREAMS_PER_USER = 10;

const sequence = z.coerce.number().int().min(0).max(2_147_483_647);

export const streamRoutes =
  (db: Database, redis: Redis, agents: AgentRegistry): FastifyPluginAsyncZod =>
  async (app) => {
    // shortcut: every API process hears about every run. Use a channel per run if that gets busy.
    const changes = new EventEmitter().setMaxListeners(0);
    const subscriber = redis.duplicate({ autoResubscribe: false });
    subscriber.on('error', (err: Error) => app.log.error({ err }, 'redis subscription failed'));
    subscriber.on('ready', () => {
      subscriber.subscribe(CHANGED_CHANNEL).catch((err: unknown) => {
        app.log.error({ err }, 'could not subscribe to run changes');
      });
    });
    subscriber.on('message', (_channel, executionId) => changes.emit(executionId));

    const closing = new AbortController();
    const open = new Map<string, number>();
    // Before close, because close waits for responses to end.
    app.addHook('preClose', async () => closing.abort());
    app.addHook('onClose', async () => subscriber.disconnect());

    /** Reads what follows `after`. Undefined once the caller may no longer see the run. */
    const read = (caller: Actor & Tenant, executionId: string, after: number) =>
      withContext(db, caller, async (tx) => {
        const [run] = await tx

          .select({
            status: agentExecution.status,
            agentId: agentExecution.agentId,
            role: workspaceMember.role,
          })
          .from(agentExecution)
          .innerJoin(
            workspaceMember,
            and(
              eq(workspaceMember.workspaceId, agentExecution.workspaceId),
              eq(workspaceMember.userId, caller.userId),
            ),
          )
          // An open stream ends with its session, also if that ended for this workspace alone.
          .innerJoin(session, and(eq(session.id, caller.sessionId), sessionCounts))
          .where(eq(agentExecution.id, executionId));
        if (!run || !roleHasPermission(run.role, 'execution:read')) return undefined;
        if (hiddenFrom(agents, run.role).includes(run.agentId)) return undefined;
        const rows = await tx
          .select()
          .from(executionEvent)
          .where(
            and(eq(executionEvent.executionId, executionId), gt(executionEvent.sequence, after)),
          )
          .orderBy(asc(executionEvent.sequence))
          .limit(BATCH);
        const events = rows.map((row) => ({
          sequence: row.sequence,
          type: row.type,
          payload: row.payload,
          createdAt: row.createdAt.toISOString(),
        }));
        return { events, more: rows.length === BATCH, finished: isFinished(run.status) };
      });

    app.get(
      '/workspaces/:workspaceId/executions/:executionId/events',
      {
        config: { access: 'execution:read' },
        schema: {
          tags: ['Executions'],
          description: `Up to ${BATCH} events after the given sequence number, oldest first.`,
          params: executionParams,
          querystring: z.object({ after: sequence.default(0) }),
          response: { 200: dataOf(z.array(eventSchema)) },
        },
      },
      async (request) => {
        const page = await read(tenantOf(request), request.params.executionId, request.query.after);
        if (!page) throw new AppError('NOT_FOUND', 'Execution not found');
        return { data: page.events };
      },
    );

    app.get(
      '/workspaces/:workspaceId/executions/:executionId/stream',
      {
        config: { access: 'execution:read' },
        schema: {
          tags: ['Executions'],
          description:
            'Server-sent events. Each id is a sequence number; send it back in Last-Event-ID to resume. Ends when the run does.',
          params: executionParams,
          headers: z.object({ 'last-event-id': sequence.optional() }),
        },
      },
      async (request, reply) => {
        const caller = tenantOf(request);
        const { executionId } = request.params;
        const after = request.headers['last-event-id'] ?? 0;
        if (!(await read(caller, executionId, after))) {
          throw new AppError('NOT_FOUND', 'Execution not found');
        }
        const mine = open.get(caller.userId) ?? 0;
        if (mine >= MAX_STREAMS_PER_USER) {
          throw new AppError('RATE_LIMITED', 'Too many open streams');
        }
        open.set(caller.userId, mine + 1);
        const stream = Readable.from(follow(caller, executionId, after));
        stream.once('close', () => {
          const left = open.get(caller.userId)! - 1;
          if (left) open.set(caller.userId, left);
          else open.delete(caller.userId);
        });
        return (
          reply
            .header('content-type', 'text/event-stream')
            // no-transform: a proxy that compresses would hold events back until it has enough of them.
            .header('cache-control', 'no-store, no-transform')
            .header('x-accel-buffering', 'no')
            .send(stream)
        );
      },
    );

    async function* follow(
      caller: Actor & Tenant,
      executionId: string,
      after: number,
    ): AsyncGenerator<string, void> {
      const deadline = Date.now() + MAX_STREAM_MS;
      yield 'retry: 1000\n\n';
      while (Date.now() < deadline && !closing.signal.aborted) {
        // Listening starts before the read, so a change between the two is not missed.
        const wait = new AbortController();
        const changed = once(changes, executionId, {
          signal: AbortSignal.any([wait.signal, closing.signal, AbortSignal.timeout(POLL_MS)]),
        }).catch(() => undefined);
        try {
          const page = await read(caller, executionId, after);
          if (!page) return;
          for (const event of page.events) yield frame(event);
          after = page.events.at(-1)?.sequence ?? after;
          if (page.more) continue;
          if (page.finished) {
            yield 'event: end\ndata: {}\n\n';
            return;
          }
          if (!page.events.length) yield ': waiting\n\n';
          await changed;
        } finally {
          wait.abort();
        }
      }
    }
  };

const frame = (event: ExecutionEvent) =>
  `id: ${event.sequence}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
