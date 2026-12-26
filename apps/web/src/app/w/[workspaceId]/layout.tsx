'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { controlClass, Failure, Loading } from '../../../components/ui.tsx';
import { api } from '../../../lib/api.ts';
import {
  usePendingApprovals,
  useWorkspace,
  useWorkspaceId,
  useWorkspaces,
} from '../../../lib/queries.ts';

const SECTIONS = [
  ['runs', 'Runs'],
  ['approvals', 'Approvals'],
  ['members', 'Members'],
  ['settings', 'Settings'],
] as const;

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const id = useWorkspaceId();
  const workspace = useWorkspace();
  useEffect(() => {
    if (workspace.data) localStorage.setItem('workspace', id);
  }, [workspace.data, id]);
  return (
    <div className="mx-auto max-w-7xl px-5 pb-20">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:p-3">
        Skip to content
      </a>
      <Header />
      <main id="content">
        {workspace.data ? (
          children
        ) : workspace.error ? (
          <div className="space-y-4">
            <Failure error={workspace.error} />
            <Link href="/">Go to your workspaces</Link>
          </div>
        ) : (
          <Loading />
        )}
      </main>
    </div>
  );
}

function Header() {
  const id = useWorkspaceId();
  const path = usePathname();
  const router = useRouter();
  const cache = useQueryClient();
  const { data: workspaces } = useWorkspaces();
  const { data: pending } = usePendingApprovals();
  const signOut = useMutation({
    mutationFn: () => api('POST', '/auth/sign-out', {}),
    onSuccess: () => {
      cache.clear();
      router.replace('/sign-in');
    },
  });
  return (
    <header className="mb-10 flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-line py-4">
      <select
        aria-label="Workspace"
        value={id}
        onChange={({ target }) =>
          router.push(target.value.startsWith('/') ? target.value : `/w/${target.value}/runs`)
        }
        className={`${controlClass} max-w-56 font-semibold`}
      >
        {workspaces?.data.map((workspace) => (
          <option key={workspace.id} value={workspace.id}>
            {workspace.name}
          </option>
        ))}
        <option value="/workspaces/new">Create a workspace…</option>
      </select>
      <nav aria-label="Workspace" className="flex flex-wrap gap-x-6 gap-y-1">
        {SECTIONS.map(([section, label]) => {
          const current = path.startsWith(`/w/${id}/${section}`);
          return (
            <Link
              key={section}
              href={`/w/${id}/${section}`}
              aria-current={current ? 'page' : undefined}
              className="py-2 text-soft hover:text-ink aria-[current]:font-semibold aria-[current]:text-ink aria-[current]:underline aria-[current]:decoration-2 aria-[current]:underline-offset-8"
            >
              {label}{' '}
              {section === 'approvals' && !!pending?.length && (
                <span className="ml-1 inline-block rounded-full bg-wait px-2 text-sm font-semibold text-ground">
                  {pending.length}
                  <span className="sr-only"> waiting</span>
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="flex gap-5 text-soft sm:ml-auto">
        <button type="button" className="py-2 hover:text-ink" onClick={switchTheme}>
          Switch theme
        </button>
        <button type="button" className="py-2 hover:text-ink" onClick={() => signOut.mutate()}>
          Sign out
        </button>
      </div>
      <Failure error={signOut.error} />
    </header>
  );
}

/** Kept in a cookie so the server sends the right colours and the page does not flash. */
function switchTheme() {
  const { dataset } = document.documentElement;
  dataset.theme = dataset.theme === 'light' ? 'dark' : 'light';
  document.cookie = `theme=${dataset.theme}; path=/; max-age=31536000; samesite=lax`;
}
