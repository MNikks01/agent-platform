import type { CodeReview as Review } from '@platform/contracts';
import { counted } from '../../lib/format.ts';
import { Bullets } from '../../components/ui.tsx';

type Finding = Review['findings'][number];

const SEVERITY: Record<Finding['severity'], [label: string, className: string]> = {
  high: ['High', 'text-bad'],
  medium: ['Medium', 'text-wait'],
  low: ['Low', 'text-soft'],
};
const CATEGORY: Record<Finding['category'], string> = {
  bug: 'Bug',
  security: 'Security',
  performance: 'Performance',
  design: 'Design',
  tests: 'Tests',
};

export function CodeReview({ report }: { report: Review }) {
  const { repository, commit, base, findings, opened, files, untested } = report;
  const addressOf = ({ file, line }: Finding) =>
    `${repository}/blob/${commit}/${file.split('/').map(encodeURIComponent).join('/')}#L${line}`;
  return (
    <div className="space-y-8">
      <div className="max-w-prose space-y-3">
        <p className="text-lg font-semibold">
          {findings.length ? counted(findings.length, 'finding') : 'Nothing was found.'}
        </p>
        <p className="whitespace-pre-line">{report.summary}</p>
        <p className="text-sm break-words text-soft">
          {base ? (
            <>
              Reviewed what changed from <code>{base.slice(0, 10)}</code> to{' '}
              <code>{commit.slice(0, 10)}</code>.
            </>
          ) : (
            <>
              Reviewed the repository at <code>{commit.slice(0, 10)}</code>.
            </>
          )}{' '}
          Opened {opened.length} of {counted(files, 'file')}. Every quotation was found in its file.
          Whether it is a problem is the judgement of a model, and no code was run.
        </p>
      </div>
      {findings.length > 0 && (
        <section>
          <h3 className="mb-4">Findings</h3>
          <ol className="space-y-8">
            {findings.map((finding, index) => (
              <li key={index} className="space-y-2">
                <p className="text-sm break-words">
                  <span className={`font-semibold ${SEVERITY[finding.severity][1]}`}>
                    {SEVERITY[finding.severity][0]}
                  </span>
                  , {CATEGORY[finding.category].toLowerCase()}, in{' '}
                  <a href={addressOf(finding)} target="_blank" rel="noreferrer noopener">
                    {finding.file}, line {finding.line}
                  </a>{' '}
                  (opens in a new tab)
                  {finding.inChange === false && '. The change did not touch these lines'}
                </p>
                <p className="max-w-prose font-semibold">{finding.problem}</p>
                <pre
                  tabIndex={0}
                  role="region"
                  aria-label={`Code of finding ${index + 1}`}
                  className="overflow-auto rounded-md border border-line p-3 font-mono text-sm"
                >
                  {finding.quote}
                </pre>
                <p className="max-w-prose">{finding.suggestion}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
      {untested && untested.tests === 0 && (
        <p>This repository has no tests that were recognised.</p>
      )}
      {untested && untested.tests > 0 && untested.total > 0 && (
        <section>
          <h3 className="mb-1">Files that no test reaches ({untested.total})</h3>
          <p className="mb-3 max-w-prose text-sm text-soft">
            Found by following the imports of {counted(untested.tests, 'test file')}. Tests that
            start the program from outside are not seen.
          </p>
          <ul className="list-disc space-y-1 pl-5 break-all">
            {untested.files.map(({ path, lines, neededBy }) => (
              <li key={path}>
                {path}: {counted(lines, 'line')}
                {neededBy > 0 && `, needed by ${counted(neededBy, 'other file')}`}
              </li>
            ))}
          </ul>
        </section>
      )}
      <Bullets title="Packages it names, looked up at osv.dev" items={report.dependencies ?? []} />
      <Bullets title="What this review could not cover" items={report.gaps} />
      {opened.length > 0 && (
        <details>
          <summary className="cursor-pointer">Files that were opened ({opened.length})</summary>
          <ul className="mt-3 list-disc space-y-1 pl-5 break-all">
            {opened.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
