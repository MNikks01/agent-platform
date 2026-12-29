import { createExecution, currentRole } from '@platform/agent-runtime';
import { incidentOf, keptAlerts } from '@platform/agents/incident-response';
import {
  alertKey,
  alertNotification,
  alertOverview,
  AppError,
  dataOf,
  roleHasPermission,
  workspaceParams,
  type AlertNotification,
} from '@platform/contracts';
import { schema, withContext, writeAudit, type Transaction } from '@platform/database';
import { and, count, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { tenantOf } from '../common/access.ts';
import { recordAudit } from './audit.ts';
import { announce, type RuntimeDependencies } from './executions.ts';

const { agentExecution, alertIncident, alertSource, user } = schema;

const AGENT = 'incident-response';
/** In each workspace. A storm of alerts must not become a storm of costs. */
const MAX_STARTS_PER_HOUR = 10;
/** Alertmanager repeats what still fires every few hours. After this long, it is a new incident. */
const SILENCE = sql`interval '24 hours'`;
/** Incidents without a run. The others go with their run. */
const KEEP = sql`interval '90 days'`;
const SHOWN = 20;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const bearer = z.object({ authorization: z.string().regex(/^Bearer \S+$/) });

interface Source {
  workspaceId: string;
  userId: string;
}
type Incident = typeof alertIncident.$inferSelect;

/** Alerts from a workspace's Alertmanager start Incident Response, once for each incident. */
export const alertRoutes =
  (deps: RuntimeDependencies): FastifyPluginAsyncZod =>
  async (app) => {
    const { config, db, agents } = deps;
    const agent = agents.get(AGENT)!;

    app.get(
      '/workspaces/:workspaceId/alerts',
      {
        config: { access: 'integration:read' },
        schema: {
          tags: ['Alerts'],
          params: workspaceParams,
          response: { 200: dataOf(alertOverview) },
        },
      },
      async (request) => {
        const tenant = tenantOf(request);
        const { workspaceId } = tenant;
        return withContext(db, tenant, async (tx) => {
          const [source] = await tx
            .select({
              createdAt: alertSource.createdAt,
              person: user.name,
              userId: alertSource.createdBy,
            })
            .from(alertSource)
            .innerJoin(user, eq(user.id, alertSource.createdBy))
            .where(eq(alertSource.workspaceId, workspaceId));
          const role = source && (await currentRole(tx, workspaceId, source.userId));
          const incidents = await tx
            .select()
            .from(alertIncident)
            .where(eq(alertIncident.workspaceId, workspaceId))
            .orderBy(desc(alertIncident.id))
            .limit(SHOWN);
          return {
            data: {
              source: source
                ? {
                    createdAt: source.createdAt.toISOString(),
                    person: source.person,
                    works: role !== undefined && roleHasPermission(role, 'execution:run'),
                  }
                : null,
              incidents: incidents.map((row) => ({
                id: row.id,
                title: row.title,
                firstAt: row.firstAt.toISOString(),
                lastAt: row.lastAt.toISOString(),
                resolvedAt: row.resolvedAt?.toISOString() ?? null,
                notifications: row.notifications,
                alerts: row.alerts,
                executionId: row.executionId,
                problem: row.problem,
              })),
            },
          };
        });
      },
    );

    app.post(
      '/workspaces/:workspaceId/alerts/key',
      {
        config: { access: 'integration:manage' },
        schema: {
          tags: ['Alerts'],
          description: 'Makes a key for Alertmanager. An earlier one stops working at once.',
          params: workspaceParams,
          response: { 201: dataOf(alertKey) },
        },
      },
      async (request, reply) => {
        const tenant = tenantOf(request);
        const { workspaceId, userId } = tenant;
        const key = `alerts_${randomBytes(32).toString('base64url')}`;
        const values = { keyHash: sha256(key), createdBy: userId, createdAt: new Date() };
        await withContext(db, tenant, async (tx) => {
          await tx
            .insert(alertSource)
            .values({ workspaceId, ...values })
            .onConflictDoUpdate({ target: alertSource.workspaceId, set: values });
          await recordAudit(tx, request, {
            workspaceId,
            action: 'alerts.connected',
            target: ['workspace', workspaceId],
          });
        });
        const address = `${config.API_ORIGIN}/api/v1/alerts/alertmanager`;
        return reply.status(201).send({ data: { key, address } });
      },
    );

    app.delete(
      '/workspaces/:workspaceId/alerts/key',
      {
        config: { access: 'integration:manage' },
        schema: { tags: ['Alerts'], params: workspaceParams, response: { 204: z.null() } },
      },
      async (request, reply) => {
        const tenant = tenantOf(request);
        const { workspaceId } = tenant;
        await withContext(db, tenant, async (tx) => {
          const gone = await tx
            .delete(alertSource)
            .where(eq(alertSource.workspaceId, workspaceId))
            .returning();
          if (!gone[0]) throw new AppError('NOT_FOUND', 'There is no key for alerts');
          await recordAudit(tx, request, {
            workspaceId,
            action: 'alerts.removed',
            target: ['workspace', workspaceId],
          });
        });
        return reply.status(204).send(null);
      },
    );

    app.post(
      '/alerts/alertmanager',
      {
        // No session: the key in the header says which workspace this is.
        config: { access: 'public' },
        schema: {
          tags: ['Alerts'],
          description: 'Takes what Alertmanager posts to a webhook, with the key as bearer token.',
          body: alertNotification,
          response: { 202: dataOf(z.object({ executionId: z.uuid().nullable() })) },
        },
      },
      async (request, reply) => {
        const source = await findSource(request.headers);
        const incident = await withContext(db, source, (tx) => record(tx, source, request.body));
        const executionId =
          incident && !incident.executionId && !incident.problem
            ? await start(source, incident, request.id)
            : (incident?.executionId ?? null);
        return reply.status(202).send({ data: { executionId } });
      },
    );

    async function findSource(headers: unknown): Promise<Source> {
      const given = bearer.safeParse(headers);
      const { rows } = given.success
        ? await db.execute<{ workspace: string; person: string }>(
            sql`select * from find_alert_source(${sha256(given.data.authorization.slice(7))})`,
          )
        : { rows: [] };
      if (!rows[0]) throw new AppError('UNAUTHENTICATED', 'This key is not known');
      return { workspaceId: rows[0].workspace, userId: rows[0].person };
    }

    /** Adds a message to its incident, or begins one. Undefined if there is nothing to examine. */
    async function record(
      tx: Transaction,
      { workspaceId }: Source,
      message: AlertNotification,
    ): Promise<Incident | undefined> {
      // One message at a time in each workspace, so neither an incident nor the limit is counted twice.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`alerts:${workspaceId}`}, 0))`,
      );
      const mine = eq(alertIncident.workspaceId, workspaceId);
      const groupHash = sha256(message.groupKey);
      const isOpen = and(
        mine,
        eq(alertIncident.groupHash, groupHash),
        isNull(alertIncident.resolvedAt),
      );
      await tx
        .update(alertIncident)
        .set({ resolvedAt: sql`${alertIncident.lastAt}` })
        .where(and(isOpen, lt(alertIncident.lastAt, sql`now() - ${SILENCE}`)));
      const [open] = await tx.select().from(alertIncident).where(isOpen);
      if (!open && message.status === 'resolved') return undefined;
      const [recent] = await tx
        .select({ total: count() })
        .from(alertIncident)
        .innerJoin(agentExecution, eq(agentExecution.id, alertIncident.executionId))
        .where(and(mine, gt(agentExecution.createdAt, sql`now() - interval '1 hour'`)));
      const problem =
        recent!.total >= MAX_STARTS_PER_HOUR
          ? `Alerts started ${MAX_STARTS_PER_HOUR} runs in the last hour already`
          : null;
      if (open) {
        const [row] = await tx
          .update(alertIncident)
          .set({
            alerts: keptAlerts(open.alerts, message),
            notifications: open.notifications + 1,
            lastAt: new Date(),
            ...(message.status === 'resolved'
              ? { resolvedAt: new Date() }
              : // What stopped a run the last time may be over.
                !open.executionId && { problem }),
          })
          .where(eq(alertIncident.id, open.id))
          .returning();
        return message.status === 'resolved' ? undefined : row;
      }
      await tx
        .delete(alertIncident)
        .where(
          and(
            mine,
            isNull(alertIncident.executionId),
            lt(alertIncident.lastAt, sql`now() - ${KEEP}`),
          ),
        );
      const alerts = keptAlerts([], message);
      const [row] = await tx
        .insert(alertIncident)
        .values({
          workspaceId,
          groupHash,
          title: incidentOf(alerts, Date.now()).title,
          alerts,
          problem,
        })
        .returning();
      return row;
    }

    /** If this stops halfway, Alertmanager sends the message again and the same run is found. */
    async function start(source: Source, incident: Incident, requestId: string) {
      const { workspaceId, userId } = source;
      const idempotencyKey = `alert:${incident.id}`;
      const existing = () =>
        withContext(db, source, async (tx) => {
          const [row] = await tx
            .select()
            .from(agentExecution)
            .where(
              and(
                eq(agentExecution.workspaceId, workspaceId),
                eq(agentExecution.idempotencyKey, idempotencyKey),
              ),
            );
          return row;
        });
      let execution = await existing();
      let problem: string | null = null;
      if (!execution) {
        const role = await withContext(db, source, (tx) => currentRole(tx, workspaceId, userId));
        if (role && roleHasPermission(role, 'execution:run')) {
          try {
            ({ execution } = await createExecution(
              db,
              { ...source, requestId },
              {
                agent,
                input: agent.input.parse(incidentOf(incident.alerts, Date.now()).input),
                idempotencyKey,
                maxActivePerWorkspace: config.MAX_ACTIVE_RUNS,
              },
            ));
          } catch (error) {
            // Such as too many runs, or an agent that was turned off. Anything else is sent again.
            if (!(error instanceof AppError)) throw error;
            // Two messages at once can also end here.
            execution = await existing();
            if (!execution) problem = error.message;
          }
        } else {
          problem = 'The person who made the key may not start runs here any more';
        }
      }
      await withContext(db, source, async (tx) => {
        await tx
          .update(alertIncident)
          .set({ executionId: execution?.id ?? null, problem })
          .where(eq(alertIncident.id, incident.id));
        if (!execution) return;
        await writeAudit(tx, {
          workspaceId,
          actorUserId: userId,
          action: 'alerts.run_started',
          target: ['execution', execution.id],
          metadata: { incident: incident.id, title: incident.title },
          requestId,
        });
      });
      if (execution) await announce(deps, execution);
      return execution?.id ?? null;
    }
  };
