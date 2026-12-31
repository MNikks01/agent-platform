'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';
import { EntryLayout } from '../../../components/entry-layout.tsx';
import { Button, Failure } from '../../../components/ui.tsx';
import { api } from '../../../lib/api.ts';

const KEY = 'invitation';
const noChanges = () => () => {};
const readLink = () => location.hash.slice(1) || (sessionStorage.getItem(KEY) ?? '');

/** The token arrives in the URL fragment, which no server sees. It survives signing in this tab. */
export default function AcceptInvitation() {
  const link = useSyncExternalStore(noChanges, readLink, () => undefined);
  const router = useRouter();
  const cache = useQueryClient();
  useEffect(() => {
    if (!location.hash) return;
    sessionStorage.setItem(KEY, location.hash.slice(1));
    history.replaceState(null, '', location.pathname);
  }, []);
  const accept = useMutation({
    mutationFn: async (saved: URLSearchParams) => {
      const workspace = saved.get('workspace')!;
      const token = saved.get('token');
      await api('POST', `/workspaces/${encodeURIComponent(workspace)}/invitations/accept`, {
        token,
      });
      sessionStorage.removeItem(KEY);
      await cache.invalidateQueries({ queryKey: ['workspaces'] });
      router.replace(`/w/${workspace}`);
    },
  });
  if (link === undefined) return null;
  const saved = new URLSearchParams(link);
  const invitation = saved.get('workspace') && saved.get('token') ? saved : undefined;
  return (
    <EntryLayout>
      {invitation ? (
        <>
          <h1>Join the workspace</h1>
          <p className="mt-4 mb-6">
            You need to be signed in with the email address the invitation was sent to.
          </p>
          <Button
            kind="primary"
            disabled={accept.isPending}
            onClick={() => accept.mutate(invitation)}
          >
            Accept invitation
          </Button>
          <div className="mt-6">
            <Failure error={accept.error} />
          </div>
        </>
      ) : (
        <>
          <h1>This invitation link is incomplete</h1>
          <p className="mt-4">Open the link from the email again, or ask for a new invitation.</p>
        </>
      )}
    </EntryLayout>
  );
}
