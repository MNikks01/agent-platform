'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as m from 'motion/react-m';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Brand, ICONS } from '../../../components/icons.tsx';
import { controlClass, Failure, Loading } from '../../../components/ui.tsx';
import { api } from '../../../lib/api.ts';
import {
  useCan,
  usePendingApprovals,
  useWorkspace,
  useWorkspaceId,
  useWorkspaces,
} from '../../../lib/queries.ts';
import { switchTheme } from '../../../lib/theme.ts';

const SECTIONS = [
  ['', 'Overview', ICONS.overview],
  ['agents', 'Agents', ICONS.agents],
  ['runs', 'Runs', ICONS.runs],
  ['approvals', 'Approvals', ICONS.approvals],
  ['usage', 'Usage', ICONS.usage],
  ['performance', 'Performance', ICONS.performance],
  ['feedback', 'Feedback', ICONS.feedback],
  ['evaluations', 'Test results', ICONS.evaluations],
  ['audit', 'Audit log', ICONS.audit],
  ['members', 'Members', ICONS.members],
  ['settings', 'Settings', ICONS.settings],
] as const;

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const id = useWorkspaceId();
  const workspace = useWorkspace();
  useEffect(() => {
    if (workspace.data) localStorage.setItem('workspace', id);
  }, [workspace.data, id]);
  return (
    <div className="lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)]">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:m-2 focus:rounded-md focus:bg-accent focus:px-4 focus:py-2 focus:text-accent-ink"
      >
        Skip to content
      </a>
      <Header />
      <main
        id="content"
        className="mx-auto w-full max-w-[82rem] min-w-0 px-5 pt-8 pb-24 sm:px-8 lg:px-12 lg:pt-10"
      >
        {workspace.data ? (
          children
        ) : workspace.error ? (
          <div className="space-y-4">
            <Failure error={workspace.error} />
            <Link href="/">Go to your workspaces</Link>
          </div>
        ) : (
          <Loading shape="page" />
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
  const canAudit = useCan('audit:read');
  const sections = useRef<HTMLElement>(null);
  useEffect(() => {
    // On a phone the sections are one row that scrolls: bring the open one into view.
    const open = sections.current?.querySelector<HTMLElement>('[aria-current]');
    if (open) sections.current!.scrollLeft = open.offsetLeft - 80;
  }, [path]);
  const signOut = useMutation({
    mutationFn: () => api('POST', '/auth/sign-out', {}),
    onSuccess: () => {
      cache.clear();
      router.replace('/sign-in');
    },
  });
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line bg-rail px-5 pt-4 sm:px-8 lg:sticky lg:top-0 lg:h-dvh lg:flex-col lg:flex-nowrap lg:items-stretch lg:gap-y-5 lg:overflow-y-auto lg:border-r lg:border-b-0 lg:px-4 lg:py-6">
      <div className="hidden px-2 lg:block">
        <Brand />
      </div>
      <select
        aria-label="Workspace"
        value={id}
        onChange={({ target }) =>
          router.push(target.value.startsWith('/') ? target.value : `/w/${target.value}`)
        }
        className={`${controlClass} min-w-0 flex-1 font-semibold lg:min-h-11 lg:flex-none`}
      >
        {workspaces?.data.map((workspace) => (
          <option key={workspace.id} value={workspace.id}>
            {workspace.name}
          </option>
        ))}
        <option value="/workspaces/new">Create a workspace…</option>
      </select>
      <nav
        ref={sections}
        aria-label="Workspace"
        className="strip relative order-last -mx-5 flex w-[calc(100%+2.5rem)] gap-1 overflow-x-auto px-4 sm:-mx-8 sm:w-[calc(100%+4rem)] sm:px-7 lg:order-none lg:mx-0 lg:w-auto lg:flex-col lg:overflow-visible lg:px-0"
      >
        {SECTIONS.filter(([section]) => section !== 'audit' || canAudit).map(
          ([section, label, icon]) => {
            const href = section ? `/w/${id}/${section}` : `/w/${id}`;
            const current = section ? path.startsWith(href) : path === href;
            const waiting = section === 'approvals' && !!pending?.length;
            return (
              <Link
                key={section}
                href={href}
                aria-current={current ? 'page' : undefined}
                className="relative flex shrink-0 items-center gap-3 rounded-md px-3 py-2.5 text-soft -outline-offset-2 hover:text-ink aria-[current]:font-semibold aria-[current]:text-ink lg:py-2 lg:aria-[current]:bg-panel"
              >
                {current && <Here waiting={waiting} />}
                {icon}
                <span>
                  {label}{' '}
                  {waiting && (
                    <span className="ml-1 inline-block rounded-full bg-wait px-2 text-sm font-semibold text-ground">
                      {pending.length}
                      <span className="sr-only"> waiting</span>
                    </span>
                  )}
                </span>
              </Link>
            );
          },
        )}
      </nav>
      <div className="flex text-soft lg:mt-auto lg:flex-col lg:border-t lg:border-line lg:pt-4">
        <Link href="/account" className={TOOL}>
          {ICONS.account}
          <span className="max-lg:sr-only">Your account</span>
        </Link>
        <button type="button" className={TOOL} onClick={switchTheme}>
          {ICONS.theme}
          <span className="max-lg:sr-only">Switch theme</span>
        </button>
        <button type="button" className={TOOL} onClick={() => signOut.mutate()}>
          {ICONS.leave}
          <span className="max-lg:sr-only">Sign out</span>
        </button>
      </div>
      <Failure error={signOut.error} />
    </header>
  );
}

const TOOL =
  'flex min-h-10 min-w-10 items-center justify-center gap-3 rounded-md hover:text-ink lg:justify-start lg:px-3';

const noChanges = () => () => {};

/** The tape beside the open section. It slides there, and breaks up when somebody has to decide. */
function Here({ waiting }: { waiting: boolean }) {
  // Not in the page from the server: its inline style would be refused by the content policy.
  const isInBrowser = useSyncExternalStore(
    noChanges,
    () => true,
    () => false,
  );
  if (!isInBrowser) return null;
  return (
    <m.span
      aria-hidden
      layoutId="here"
      className={`absolute inset-x-3 bottom-0 h-1 rounded-full lg:inset-x-auto lg:inset-y-1.5 lg:left-0 lg:h-auto lg:w-1 ${
        waiting ? 'bg-mark-wait' : 'bg-mark'
      }`}
    />
  );
}
