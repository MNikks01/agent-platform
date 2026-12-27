'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AccountForm } from '../../../../components/account-form.tsx';
import { Connections } from '../../../../components/connections.tsx';
import { Button, controlClass, Failure, Field } from '../../../../components/ui.tsx';
import { api } from '../../../../lib/api.ts';
import { useCan, useWorkspace, useWorkspaceId } from '../../../../lib/queries.ts';

export default function Settings() {
  return (
    <div className="space-y-14">
      <General />
      <Connections />
      {useCan('workspace:delete') && <DeleteWorkspace />}
    </div>
  );
}

function DeleteWorkspace() {
  const id = useWorkspaceId();
  const cache = useQueryClient();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <section>
        <h2>Delete this workspace</h2>
        <p className="mt-3 mb-5 max-w-prose">
          Its runs, reports, connections and audit log are erased for everyone.
        </p>
        <Button onClick={() => setOpen(true)}>Delete workspace</Button>
      </section>
    );
  }
  return (
    <section className="max-w-lg">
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
      className="max-w-lg space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        save.mutate({
          name: form.get('name'),
          allowSelfApproval: form.get('allowSelfApproval') === 'on',
          monthlyBudgetUsd: Number(form.get('monthlyBudgetUsd')),
        });
      }}
    >
      <h1>Settings</h1>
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
