'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { AccountForm } from '../../../components/account-form.tsx';
import { EntryLayout } from '../../../components/entry-layout.tsx';
import { api, type Workspace } from '../../../lib/api.ts';

export default function NewWorkspace() {
  const router = useRouter();
  const cache = useQueryClient();
  return (
    <EntryLayout>
      <AccountForm
        title="Create a workspace"
        action="Create workspace"
        inputs={[
          {
            name: 'name',
            label: 'Name',
            type: 'text',
            autoComplete: 'off',
            hint: 'Usually your team or project. You can change it later.',
          },
        ]}
        submit={async (values) => {
          const { data } = await api<{ data: Workspace }>('POST', '/workspaces', values);
          await cache.invalidateQueries({ queryKey: ['workspaces'] });
          router.replace(`/w/${data.id}`);
        }}
      >
        <p>Runs, approvals and members belong to one workspace. Others cannot see them.</p>
      </AccountForm>
    </EntryLayout>
  );
}
