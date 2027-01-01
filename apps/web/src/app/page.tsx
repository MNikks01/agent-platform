'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Failure, Loading } from '../components/ui.tsx';
import { useWorkspaces } from '../lib/queries.ts';

/** Sends people to the workspace they used last, or to creating their first. */
export default function Home() {
  const { data, error } = useWorkspaces();
  const router = useRouter();
  useEffect(() => {
    if (!data) return;
    const last = localStorage.getItem('workspace');
    const target = data.data.find((workspace) => workspace.id === last) ?? data.data[0];
    router.replace(target ? `/w/${target.id}` : '/workspaces/new');
  }, [data, router]);
  return (
    <main className="p-8">{error ? <Failure error={error} /> : <Loading shape="page" />}</main>
  );
}
