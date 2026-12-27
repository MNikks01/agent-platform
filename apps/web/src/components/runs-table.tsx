'use client';
import Link from 'next/link';
import type { Execution } from '../lib/api.ts';
import { describeInput } from '../lib/describe.ts';
import { dollars, duration, when } from '../lib/format.ts';
import { useAgentName, useWorkspaceId } from '../lib/queries.ts';
import { Status, Table } from './ui.tsx';

export function RunsTable({ runs, label = 'Runs' }: { runs: Execution[]; label?: string }) {
  const id = useWorkspaceId();
  const nameOf = useAgentName();
  return (
    <Table label={label} headings={['Run', 'Status', 'Started', 'Working time', 'Estimated cost']}>
      {runs.map((run) => (
        <tr key={run.id} className="border-b border-line align-top hover:bg-panel">
          <td className="max-w-md py-3 pr-4">
            <Link
              href={`/w/${id}/runs/${run.id}`}
              className="block truncate font-semibold underline-offset-4 hover:underline"
            >
              {describeInput(run.input)}
            </Link>
            <span className="text-sm text-soft">{nameOf(run.agentId)}</span>
          </td>
          <td className="py-3 pr-4">
            <Status status={run.status} />
          </td>
          <td className="py-3 pr-4 whitespace-nowrap">{when(run.createdAt)}</td>
          <td className="py-3 pr-4 whitespace-nowrap">{duration(run.usage.activeMs)}</td>
          <td className="py-3 whitespace-nowrap">{dollars(run.usage.estimatedCostUsd)}</td>
        </tr>
      ))}
    </Table>
  );
}
