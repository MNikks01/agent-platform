'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AccountForm } from '../../../../components/account-form.tsx';
import { Alerts } from '../../../../components/alerts.tsx';
import { Connections } from '../../../../components/connections.tsx';
import { Button, controlClass, Failure, Field, PageHead } from '../../../../components/ui.tsx';
import { api, apiUrl } from '../../../../lib/api.ts';
import { useCan, useWorkspace, useWorkspaceId } from '../../../../lib/queries.ts';

export default function Settings() {
  return (
    <>
      <PageHead title="Settings" />
      <div className="max-w-3xl space-y-6">
        <General />
        <Connections />
        <Alerts />
        {useCan('workspace:export') && <ExportWorkspace />}
        {useCan('workspace:delete') && <DeleteWorkspace />}
      </div>
    </>
  );
}

function ExportWorkspace() {
  const id = useWorkspaceId();
  return (
    <section className="panel">
      <h2>Export this workspace</h2>
      <p className="mt-3 mb-5 max-w-prose">
        One file with its members, runs, reports, approvals, costs and audit log, one JSON object
        for each line. Passwords and keys of connections are left out. The file can hold
        confidential text, and the audit log records the export.
      </p>
      <p className="mb-5 max-w-prose text-soft">
        The file is whole only if its last line has the type “end”. That line counts the objects and
        holds a SHA-256 of everything before it.
      </p>
      {/* The browser writes it to disk as it arrives, so a large workspace needs no memory here. */}
      <Button onClick={() => window.location.assign(apiUrl(`/workspaces/${id}/export`))}>
        Download everything
      </Button>
    </section>
  );
}

function DeleteWorkspace() {
  const id = useWorkspaceId();
  const cache = useQueryClient();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <section className="panel">
        <h2>Delete this workspace</h2>
        <p className="mt-3 mb-5 max-w-prose">
          Its runs, reports, connections and audit log are erased for everyone. Export it first if
          you may need them.
        </p>
        <Button kind="danger" onClick={() => setOpen(true)}>
          Delete workspace
        </Button>
      </section>
    );
  }
  return (
    <section className="panel">
      <AccountForm
        heading="h2"
        title="Delete this workspace"
        action="Delete for good"
        inputs={[
          {
            name: 'name',
            label: 'Type the name of the workspace',
            type: 'text',
            autoComplete: 'off',
            hint: 'Nobody can undo this.',
          },
        ]}
        submit={async ({ name }) => {
          await api('DELETE', `/workspaces/${id}`, { name });
          router.replace('/');
          cache.clear();
        }}
      >
        <Button onClick={() => setOpen(false)}>Cancel</Button>
      </AccountForm>
    </section>
  );
}

function General() {
  const id = useWorkspaceId();
  const cache = useQueryClient();
  const { data } = useWorkspace();
  const canUpdate = useCan('workspace:update');
  const save = useMutation({
    mutationFn: (patch: object) => api('PATCH', `/workspaces/${id}`, patch),
    onSuccess: () =>
      Promise.all([
        cache.invalidateQueries({ queryKey: ['workspace', id] }),
        cache.invalidateQueries({ queryKey: ['workspaces'] }),
      ]),
  });
  if (!data) return null;
  return (
    <form
      aria-label="General"
      className="panel space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        save.mutate({
          name: form.get('name'),
          allowSelfApproval: form.get('allowSelfApproval') === 'on',
          approvalNeedsSecondFactor: form.get('approvalNeedsSecondFactor') === 'on',
          monthlyBudgetUsd: Number(form.get('monthlyBudgetUsd')),
          runRetentionDays: Number(form.get('runRetentionDays')) || null,
        });
      }}
    >
      <fieldset disabled={!canUpdate || save.isPending} className="space-y-6">
        <Field label="Workspace name">
          {(ids) => (
            <input
              {...ids}
              name="name"
              required
              maxLength={80}
              defaultValue={data.name}
              className={controlClass}
            />
          )}
        </Field>
        <Field
          label="People may approve their own runs"
          hint="Turn this off to require a second person for every risky operation."
        >
          {(ids) => (
            <input
              {...ids}
              name="allowSelfApproval"
              type="checkbox"
              defaultChecked={data.allowSelfApproval}
              className="block size-5"
            />
          )}
        </Field>
        <Field
          label="Approving needs a second factor"
          hint="Only people who protect their account with an app can approve. You need it yourself to change this."
        >
          {(ids) => (
            <input
              {...ids}
              name="approvalNeedsSecondFactor"
              type="checkbox"
              defaultChecked={data.approvalNeedsSecondFactor}
              className="block size-5"
            />
          )}
        </Field>
        <Field
          label="Model budget per month, US dollars"
          hint="Runs stop when their estimated cost reaches this. It starts again on the first of the month, UTC."
        >
          {(ids) => (
            <input
              {...ids}
              name="monthlyBudgetUsd"
              type="number"
              min={0}
              max={100000}
              step={1}
              required
              defaultValue={data.monthlyBudgetUsd}
              className={controlClass}
            />
          )}
        </Field>
        <Field
          label="Erase finished runs after, days"
          hint="Their reports, steps and costs go too, within an hour, and nobody can bring them back. At least 31. Empty keeps them. The audit log stays."
        >
          {(ids) => (
            <input
              {...ids}
              name="runRetentionDays"
              type="number"
              min={31}
              max={3650}
              step={1}
              defaultValue={data.runRetentionDays ?? ''}
              className={controlClass}
            />
          )}
        </Field>
        {canUpdate && (
          <Button type="submit" kind="primary">
            Save changes
          </Button>
        )}
      </fieldset>
      {!canUpdate && <p className="text-soft">Only owners and admins can change these.</p>}
      <Failure error={save.error} />
      <p role="status">{save.isSuccess && 'Changes saved.'}</p>
    </form>
  );
}
