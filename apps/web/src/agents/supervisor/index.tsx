'use client';

import type { Grade, SupervisorReport as Report } from '@platform/contracts';
import Link from 'next/link';
import { Bullets } from '../../components/ui.tsx';
import { useWorkspaceId } from '../../lib/queries.ts';

type Subtask = Report['subtasks'][number];

const HEADLINE: Record<Report['outcome'], string> = {
  answered: 'All parts of the task were done.',
  partly: 'Some of the work has no result.',
  needs_answer: 'It needs an answer from you first.',
  failed: 'No part of the task could be done.',
};
const STATUS: Record<Subtask['status'], [label: string, className: string]> = {
  completed: ['Finished', 'text-good'],
  failed: ['Failed', 'text-bad'],
  cancelled: ['Cancelled', 'text-wait'],
  timed_out: ['Out of time', 'text-bad'],
  skipped: ['Left out', 'text-wait'],
};

const GRADE: Record<Grade, [label: string, className: string]> = {
  verified: ['Verified', 'text-good'],
  probable: ['Probable', 'text-soft'],
  unverified: ['Not verified', 'text-wait'],
  conflicting: ['Conflicting', 'text-bad'],
  missing: ['Missing', 'text-bad'],
};

export function Result({ value }: { value: unknown }) {
  const report = value as Report;
  const workspaceId = useWorkspaceId();
  const byId = new Map(report.subtasks.map((item) => [item.id, item]));
  const nameOf = (id: string) => {
    const item = byId.get(id);
    return item ? `${item.agentName} (${id})` : id;
  };
  const RunLink = ({ item, children }: { item: Subtask; children: string }) =>
    item.executionId ? (
      <Link href={`/w/${workspaceId}/runs/${item.executionId}`}>{children}</Link>
    ) : (
      <>{children}</>
    );
  return (
    <div className="space-y-8">
      <div className="max-w-prose space-y-3">
        <p className="text-lg font-semibold">{HEADLINE[report.outcome]}</p>
        <p className="whitespace-pre-line">{report.summary}</p>
        {report.findings.some(({ evidence }) => evidence.length) && (
          <p className="text-sm text-soft">A model wrote this summary from the reports below.</p>
        )}
      </div>
      <Bullets title="Not certain" items={report.cautions ?? []} />
      <Bullets title="Please answer" items={report.questions} />
      {report.findings.length > 0 && (
        <section>
          <h3 className="mb-1">Findings</h3>
          <p className="mb-4 max-w-prose text-sm text-soft">
            Code took every quotation from the report it names. The grade says how certain that
            report is of the weakest passage quoted, and not whether the sentence of the model
            follows from it.
          </p>
          <ol className="space-y-6">
            {report.findings.map(({ text, evidence, grade }, index) => (
              <li key={index} className="max-w-prose space-y-2">
                <p className="font-semibold">{text}</p>
                {grade && (
                  <p className={`text-sm font-semibold ${GRADE[grade][1]}`}>{GRADE[grade][0]}</p>
                )}
                {evidence.map(({ subtask, quote }, at) => {
                  const item = byId.get(subtask);
                  return (
                    <figure key={at} className="border-l-2 border-line pl-3">
                      <blockquote className="break-words">{quote}</blockquote>
                      <figcaption className="text-sm text-soft">
                        {item ? <RunLink item={item}>{nameOf(subtask)}</RunLink> : subtask}
                      </figcaption>
                    </figure>
                  );
                })}
              </li>
            ))}
          </ol>
        </section>
      )}
      <Bullets
        title="Where the reports differ"
        items={report.conflicts.map(({ about, between }) =>
          between.length ? `${about} (${between.map(nameOf).join(', ')})` : about,
        )}
      />
      <Bullets title="Still open" items={report.open} />
      {report.subtasks.length > 0 && (
        <section>
          <h3 className="mb-4">Who did what</h3>
          <ol className="space-y-4">
            {report.subtasks.map((item) => (
              <li key={item.id} className="max-w-prose space-y-1">
                <p>
                  <span className={`font-semibold ${STATUS[item.status][1]}`}>
                    {STATUS[item.status][0]}
                  </span>
                  : <RunLink item={item}>{nameOf(item.id)}</RunLink>
                </p>
                <p>{item.task}</p>
                <p className="text-sm text-soft">
                  {item.reason}
                  {item.needs.length > 0 && ` It came after ${item.needs.map(nameOf).join(', ')}.`}
                </p>
                {item.failure && <p className="text-sm">{item.failure}</p>}
              </li>
            ))}
          </ol>
        </section>
      )}
      <Bullets title="What is missing in this report" items={report.gaps} />
    </div>
  );
}
