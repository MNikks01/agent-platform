'use client';
import type { EngineeringReport as Report } from '@platform/contracts';
import { useState } from 'react';
import { saveFile } from '../../lib/save-file.ts';
import { Bullets, Button, Json } from '../../components/ui.tsx';

const OUTCOME: Record<Report['outcome'], string> = {
  verified: 'The patch applies to a fresh copy and the tests pass.',
  tests_failed: 'The patch does not work yet: the tests did not pass in a fresh copy.',
  no_change: 'Nothing was changed.',
};

const PROOF = {
  fix: {
    shown: 'The tests fail without the fix and pass with it.',
    notShown:
      'No test fails without this change, so the tests do not prove that it fixes the problem.',
  },
  change: {
    shown: 'Its tests fail without the change and pass with it.',
    notShown:
      'The tests also pass without this change. They show that what they cover still works, not that anything new does.',
  },
};

export function EngineeringReport({ report }: { report: Report }) {
  const { outcome, patch, reproduced, before, after, commands, concerns } = report;
  const works = outcome === 'verified';
  return (
    <div className="space-y-8">
      <div className="max-w-prose space-y-3">
        <p className={`text-lg font-semibold ${outcome === 'tests_failed' ? 'text-bad' : ''}`}>
          {OUTCOME[outcome]}
        </p>
        {works && <p>{PROOF[report.kind ?? 'fix'][reproduced ? 'shown' : 'notShown']}</p>}
        <p className="whitespace-pre-line">{report.summary}</p>
      </div>
      <Bullets title="Look at this before you use the patch" items={report.warnings ?? []} />
      {concerns.length > 0 && (
        <section className="max-w-prose">
          <h3 className="mb-3">Worth checking</h3>
          <ul className="list-disc space-y-1 pl-5">
            {concerns.map((concern, index) => (
              <li key={index}>{concern}</li>
            ))}
          </ul>
        </section>
      )}
      {patch && <Patch patch={patch} />}
      <section className="space-y-4">
        <h3>Test output</h3>
        <TestRun title="Before any change" run={before} />
        {after && <TestRun title="With the patch, in a fresh copy" run={after} />}
        <p className="text-sm break-words text-soft">
          Install: <code>{commands.install || 'none'}</code>. Test: <code>{commands.test}</code>.
          Commit: <code>{report.commit}</code>
        </p>
      </section>
    </div>
  );
}

function TestRun({ title, run }: { title: string; run: Report['before'] }) {
  return (
    <details>
      <summary className="cursor-pointer">
        {title}: {run.exitCode === 0 ? 'passed' : `failed with exit code ${run.exitCode}`}
      </summary>
      <div className="mt-2">
        <Json value={run.output} label={title} />
      </div>
    </details>
  );
}

/** The first character of each line says what it is; colour only repeats it. */
const lineClass = (line: string) =>
  /^(diff|index|---|\+\+\+|new|deleted|similarity|rename)/.test(line)
    ? 'text-soft'
    : line.startsWith('+')
      ? 'text-good'
      : line.startsWith('-')
        ? 'text-bad'
        : line.startsWith('@@')
          ? 'text-soft'
          : '';

function Patch({ patch }: { patch: string }) {
  const [copied, setCopied] = useState<boolean>();
  const download = () => saveFile('change.patch', patch, 'text/x-patch');
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h3 className="mr-auto">Patch</h3>
        <Button
          onClick={() =>
            void navigator.clipboard.writeText(patch).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          Copy patch
        </Button>
        <Button onClick={download}>Download patch</Button>
        <span role="status" className="text-sm text-soft">
          {copied === true && 'Copied.'}
          {copied === false && 'The browser did not allow copying. Download it instead.'}
        </span>
      </div>
      <pre
        tabIndex={0}
        role="region"
        aria-label="Patch"
        className="max-h-[40rem] overflow-auto rounded-md border border-line p-3 font-mono text-sm"
      >
        {patch.split('\n').map((line, index) => (
          <span key={index} className={`block min-h-5 ${lineClass(line)}`}>
            {line}
          </span>
        ))}
      </pre>
      <p className="mt-2 text-sm text-soft">
        Apply it in your copy with <code>git apply change.patch</code>. Read it first.
      </p>
    </section>
  );
}
