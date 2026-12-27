'use client';
import Link from 'next/link';
import { Failure, Loading } from '../../../../components/ui.tsx';
import { useAgents, useWorkspaceId } from '../../../../lib/queries.ts';

export default function Agents() {
  const id = useWorkspaceId();
  const { data, error } = useAgents();
  return (
    <>
      <h1 className="mb-6">Agents</h1>
      <Failure error={error} />
      {!data && !error && <Loading />}
      <ul className="max-w-3xl">
        {data?.map((agent) => (
          <li key={agent.id} className="space-y-1 border-b border-line py-5">
            <h2>
              <Link
                href={`/w/${id}/agents/${agent.id}`}
                className="underline-offset-4 hover:underline"
              >
                {agent.name}
              </Link>
            </h2>
            <p className="max-w-prose">{agent.description}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
