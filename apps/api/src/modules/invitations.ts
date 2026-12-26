import {
  acceptInvitationInput,
  canManageRole,
  dataOf,
  invitation as invitationSchema,
  invitationInput,
  invitationParams,
  pageOf,
  pageQuery,
  workspaceParams,
} from '@platform/contracts';
import { schema, withContext, type Database } from '@platform/database';
import { and, desc, eq, gt, isNull, lt } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { actorOf, tenantOf } from '../common/access.ts';
import { AppError } from '../common/errors.ts';
import type { Config } from '../config.ts';
import type { Mailer } from '../infrastructure/mailer.ts';
import { recordAudit } from './audit.ts';
import { lockMembership, roleOf } from './members.ts';

const { user, workspaceInvitation: invitation, workspaceMember } = schema;
const LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const pending = () => and(isNull(invitation.acceptedAt), isNull(invitation.revokedAt));

const present = (row: typeof invitation.$inferSelect) => ({
  id: row.id,
  email: row.email,
  role: row.role,
  expiresAt: row.expiresAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
});

export const invitationRoutes =
  (db: Database, mailer: Mailer, config: Config): FastifyPluginAsyncZod =>
  async (app) => {
    app.post(
      '/workspaces/:workspaceId/invitations',
      {
        config: {
          access: 'member:manage',
          // Anyone can sign up and own a workspace, so this route could mail strangers in bulk.
          rateLimit: { max: config.AUTH_RATE_LIMIT_PER_MINUTE },
        },
        schema: {
          tags: ['Invitations'],
          description: 'Emails an invitation. A new one replaces any pending one for that address.',
          params: workspaceParams,
          body: invitationInput,
          response: { 201: dataOf(invitationSchema) },
        },
      },
      async (request, reply) => {
        const tenant = tenantOf(request);
        const { workspaceId } = tenant;
        const { email, role } = request.body;
        const token = randomBytes(32).toString('base64url');

        const row = await withContext(db, tenant, async (tx) => {
          if (!canManageRole(await lockMembership(tx, tenant), role)) {
            throw new AppError('FORBIDDEN', 'Your role cannot grant this role');
          }
          const members = await tx
            .select({ id: user.id })
            .from(workspaceMember)
            .innerJoin(user, eq(user.id, workspaceMember.userId))
            .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(user.email, email)));
          if (members.length) throw new AppError('CONFLICT', 'This person is already a member');

          await tx
            .update(invitation)
            .set({ revokedAt: new Date() })
            .where(
              and(eq(invitation.workspaceId, workspaceId), eq(invitation.email, email), pending()),
            );
          const rows = await tx
            .insert(invitation)
            .values({
              workspaceId,
              email,
              role,
              tokenHash: hash(token),
              invitedBy: tenant.userId,
              expiresAt: new Date(Date.now() + LIFETIME_MS),
            })
            .returning();
          await recordAudit(tx, request, {
            workspaceId,
            action: 'invitation.created',
            target: ['invitation', rows[0]!.id],
            metadata: { email, role },
          });
          return rows[0]!;
        });

        // The token sits in the fragment, which browsers never send to a server or a referrer.
        const link = `${config.WEB_ORIGIN}/invitations/accept#workspace=${workspaceId}&token=${token}`;
        try {
          await mailer.send({
            to: email,
            subject: 'You are invited to a workspace',
            text: `Accept the invitation: ${link}\n\nIt expires in 7 days.`,
          });
        } catch (cause) {
          throw new AppError(
            'EMAIL_DELIVERY_FAILED',
            'The invitation was saved but its email could not be sent. Invite them again to retry.',
            { cause },
          );
        }
        return reply.status(201).send({ data: present(row) });
      },
    );

    app.get(
      '/workspaces/:workspaceId/invitations',
      {
        config: { access: 'member:manage' },
        schema: {
          tags: ['Invitations'],
          description: 'Lists pending invitations, newest first.',
          params: workspaceParams,
          querystring: pageQuery,
          response: { 200: pageOf(invitationSchema) },
        },
      },
      async (request) => {
        const { cursor, limit } = request.query;
        const rows = await withContext(db, tenantOf(request), (tx) =>
          tx
            .select()
            .from(invitation)
            .where(
              and(
                pending(),
                gt(invitation.expiresAt, new Date()),
                cursor ? lt(invitation.id, cursor) : undefined,
              ),
            )
            .orderBy(desc(invitation.id))
            .limit(limit + 1),
        );
        const page = rows.slice(0, limit);
        return {
          data: page.map(present),
          nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
        };
      },
    );

    app.delete(
      '/workspaces/:workspaceId/invitations/:invitationId',
      {
        config: { access: 'member:manage' },
        schema: {
          tags: ['Invitations'],
          params: invitationParams,
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        const tenant = tenantOf(request);
        const { invitationId } = request.params;
        await withContext(db, tenant, async (tx) => {
          const actorRole = await lockMembership(tx, tenant);
          const rows = await tx
            .update(invitation)
            .set({ revokedAt: new Date() })
            .where(and(eq(invitation.id, invitationId), pending()))
            .returning();
          if (!rows[0]) throw new AppError('NOT_FOUND', 'Invitation not found');
          if (!canManageRole(actorRole, rows[0].role)) {
            throw new AppError('FORBIDDEN', 'Your role cannot revoke this invitation');
          }
          await recordAudit(tx, request, {
            workspaceId: tenant.workspaceId,
            action: 'invitation.revoked',
            target: ['invitation', invitationId],
          });
        });
        return reply.status(204).send(null);
      },
    );

    app.post(
      '/workspaces/:workspaceId/invitations/accept',
      {
        // The caller is not a member yet. The token, bound to their verified email, is the proof.
        config: { access: 'session' },
        schema: {
          tags: ['Invitations'],
          params: workspaceParams,
          body: acceptInvitationInput,
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        const { userId, email } = actorOf(request);
        const { workspaceId } = request.params;
        await withContext(db, { userId, workspaceId }, async (tx) => {
          const rows = await tx
            .update(invitation)
            .set({ acceptedAt: new Date() })
            .where(
              and(
                eq(invitation.workspaceId, workspaceId),
                eq(invitation.tokenHash, hash(request.body.token)),
                eq(invitation.email, email),
                gt(invitation.expiresAt, new Date()),
                pending(),
              ),
            )
            .returning();
          const accepted = rows[0];
          // One answer for wrong, used, revoked, expired and someone else's token.
          if (!accepted) throw new AppError('NOT_FOUND', 'Invitation not found or no longer valid');
          // An invitation is only as good as its sender: it dies if they lost the right to send it.
          const inviterRole = await roleOf(tx, workspaceId, accepted.invitedBy);
          if (!inviterRole || !canManageRole(inviterRole, accepted.role)) {
            throw new AppError('NOT_FOUND', 'Invitation not found or no longer valid');
          }
          await tx
            .insert(workspaceMember)
            .values({ workspaceId, userId, role: accepted.role })
            .onConflictDoNothing();
          await recordAudit(tx, request, {
            workspaceId,
            action: 'invitation.accepted',
            target: ['invitation', accepted.id],
            metadata: { role: accepted.role },
          });
        });
        return reply.status(204).send(null);
      },
    );
  };
