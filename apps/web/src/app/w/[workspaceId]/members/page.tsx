'use client';
import { canManageRole, ROLES, type Role } from '@platform/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Button,
  Confirm,
  controlClass,
  Failure,
  Field,
  Loading,
  PageHead,
} from '../../../../components/ui.tsx';
import { api, type Invitation, type Member, type Page } from '../../../../lib/api.ts';
import { ROLE_LABEL, when } from '../../../../lib/format.ts';
import { useCan, useWorkspace, useWorkspaceId } from '../../../../lib/queries.ts';

const Initials = ({ name }: { name: string }) => (
  <span
    aria-hidden
    className="grid size-10 shrink-0 place-items-center rounded-full border border-line bg-raised font-semibold"
  >
    {name.trim().charAt(0).toUpperCase()}
  </span>
);

const roleOptions = (actor: Role) => ROLES.filter((role) => canManageRole(actor, role));

export default function Members() {
  const id = useWorkspaceId();
  const base = `/workspaces/${id}`;
  const cache = useQueryClient();
  const { data: workspace } = useWorkspace();
  const canManage = useCan('member:manage');
  const [removing, setRemoving] = useState<Member>();
  const members = useQuery({
    queryKey: ['members', id],
    queryFn: () => api<Page<Member>>('GET', `${base}/members?limit=100`),
  });
  const refresh = () => cache.invalidateQueries({ queryKey: ['members', id] });
  const changeRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: string }) =>
      api('PATCH', `${base}/members/${userId}`, { role }),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (member: Member) => api('DELETE', `${base}/members/${member.userId}`),
    onSuccess: () => {
      setRemoving(undefined);
      return refresh();
    },
  });
  if (!workspace) return null;
  return (
    <>
      <PageHead title="Members">Who can see this workspace, and what they may do in it.</PageHead>
      <Failure error={members.error ?? changeRole.error} />
      {members.isPending && <Loading />}
      <ul className="max-w-4xl border-t border-line">
        {members.data?.data.map((member) => {
          const editable = canManage && canManageRole(workspace.role, member.role);
          return (
            <li
              key={member.userId}
              className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line py-4"
            >
              <Initials name={member.name} />
              <div className="min-w-48 flex-1">
                <p className="font-semibold">{member.name}</p>
                <p className="break-all text-soft">{member.email}</p>
              </div>
              {editable ? (
                <>
                  <select
                    aria-label={`Role of ${member.name}`}
                    value={member.role}
                    disabled={changeRole.isPending}
                    onChange={({ target }) =>
                      changeRole.mutate({ userId: member.userId, role: target.value })
                    }
                    className={`${controlClass} max-w-48`}
                  >
                    {roleOptions(workspace.role).map((role) => (
                      <option key={role} value={role}>
                        {ROLE_LABEL[role]}
                      </option>
                    ))}
                  </select>
                  <Button onClick={() => setRemoving(member)}>
                    Remove<span className="sr-only"> {member.name}</span>
                  </Button>
                </>
              ) : (
                <span>{ROLE_LABEL[member.role]}</span>
              )}
            </li>
          );
        })}
      </ul>
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          action="Remove member"
          busy={remove.isPending}
          error={remove.error}
          onConfirm={() => remove.mutate(removing)}
          onClose={() => {
            setRemoving(undefined);
            remove.reset();
          }}
        >
          <p>They lose access at once. Runs they started stop at their next tool call.</p>
        </Confirm>
      )}
      {canManage && <Invitations role={workspace.role} />}
    </>
  );
}

function Invitations({ role: actor }: { role: Role }) {
  const id = useWorkspaceId();
  const base = `/workspaces/${id}/invitations`;
  const cache = useQueryClient();
  const refresh = () => cache.invalidateQueries({ queryKey: ['invitations', id] });
  const list = useQuery({
    queryKey: ['invitations', id],
    queryFn: () => api<Page<Invitation>>('GET', `${base}?limit=100`),
  });
  const invite = useMutation({
    mutationFn: (values: Record<string, FormDataEntryValue>) => api('POST', base, values),
    onSuccess: refresh,
  });
  const revoke = useMutation({
    mutationFn: (invitationId: string) => api('DELETE', `${base}/${invitationId}`),
    onSettled: refresh,
  });
  return (
    <section className="panel mt-10 max-w-4xl" aria-labelledby="invite">
      <h2 id="invite" className="mb-4">
        Invite someone
      </h2>
      <form
        className="grid items-end gap-4 sm:grid-cols-[1fr_12rem_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          invite.mutate(Object.fromEntries(new FormData(form)), { onSuccess: () => form.reset() });
        }}
      >
        <Field label="Email">
          {(ids) => <input {...ids} name="email" type="email" required className={controlClass} />}
        </Field>
        <Field label="Role">
          {(ids) => (
            <select {...ids} name="role" defaultValue="ENGINEER" className={controlClass}>
              {roleOptions(actor).map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABEL[role]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Button type="submit" kind="primary" disabled={invite.isPending}>
          Send invitation
        </Button>
      </form>
      <div className="mt-3">
        <Failure error={invite.error ?? list.error ?? revoke.error} />
        <p role="status">{invite.isSuccess && 'Invitation sent.'}</p>
      </div>
      {!!list.data?.data.length && (
        <>
          <h2 className="mt-8 mb-2">Not accepted yet</h2>
          <ul>
            {list.data.data.map((invitation) => (
              <li
                key={invitation.id}
                className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line py-3"
              >
                <span className="min-w-48 flex-1 break-all">{invitation.email}</span>
                <span>{ROLE_LABEL[invitation.role]}</span>
                <span className="text-soft">Expires {when(invitation.expiresAt)}</span>
                <Button disabled={revoke.isPending} onClick={() => revoke.mutate(invitation.id)}>
                  Withdraw<span className="sr-only"> invitation for {invitation.email}</span>
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
