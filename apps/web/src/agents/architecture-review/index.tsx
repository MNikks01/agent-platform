import type { ArchitectureReport as Report } from '@platform/contracts';
import { Bullets, Row, Table } from '../../components/ui.tsx';
import { counted } from '../../lib/format.ts';

type Finding = Report['findings'][number];

const SEVERITY: Record<Finding['severity'], [label: string, className: string]> = {
  high: ['High', 'text-bad'],
  medium: ['Medium', 'text-wait'],
  low: ['Low', 'text-soft'],
};
const EFFORT: Record<Finding['effort'], string> = {
  small: 'small effort',
  medium: 'some effort',
  large: 'large effort',
};
const AREA: Record<Finding['area'], string> = {
  coupling: 'coupling',
  boundaries: 'boundaries',
  reliability: 'reliability',
  scalability: 'scalability',
  data: 'data',
  api: 'interface to the outside',
};

export function Result({ value }: { value: unknown }) {
  const report = value as Report;
  const { repository, commit, structure, findings, decisions, opened, files } = report;
  const addressOf = (file: string, line?: number) =>
    `${repository}/blob/${commit}/${file.split('/').map(encodeURIComponent).join('/')}${line ? `#L${line}` : ''}`;
  const circles = [...structure.componentCircles, ...structure.fileCircles];
  return (
    <div className="space-y-8">
      <div className="max-w-prose space-y-3">
        <p className="text-lg font-semibold">
          {findings.length ? counted(findings.length, 'finding') : 'No weakness was found.'}
        </p>
        <p className="whitespace-pre-line">{report.summary}</p>
        <p className="text-sm break-words text-soft">
          Reviewed the repository at <code>{commit.slice(0, 10)}</code>. Opened {opened.length} of{' '}
          {counted(files, 'file')}. No code was run.
        </p>
      </div>
      {findings.length > 0 && (
        <section>
          <h3 className="mb-1">Findings</h3>
          <p className="mb-4 max-w-prose text-sm text-soft">
            Every quotation was found in its file. How much it matters is the judgement of a model.
          </p>
          <ol className="space-y-8">
            {findings.map((finding, index) => (
              <li key={index} className="space-y-2">
                <p className="text-sm">
                  <span className={`font-semibold ${SEVERITY[finding.severity][1]}`}>
                    {SEVERITY[finding.severity][0]}
                  </span>
                  , {AREA[finding.area]}, {EFFORT[finding.effort]} to repair
                </p>
                <p className="max-w-prose font-semibold">{finding.problem}</p>
                <p className="max-w-prose">{finding.consequence}</p>
                {finding.evidence.map(({ file, line, quote }, at) => (
                  <figure key={at} className="space-y-1">
                    <figcaption className="text-sm break-all">
                      <a href={addressOf(file, line)} target="_blank" rel="noreferrer noopener">
                        {file}, line {line}
                      </a>{' '}
                      (opens in a new tab)
                    </figcaption>
                    <pre
                      tabIndex={0}
                      role="region"
                      aria-label={`Code ${at + 1} of finding ${index + 1}`}
                      className="overflow-auto rounded-md border border-line p-3 font-mono text-sm"
                    >
                      {quote}
                    </pre>
                  </figure>
                ))}
                <p className="max-w-prose">{finding.suggestion}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
      {decisions.length > 0 && (
        <section>
          <h3 className="mb-1">Decisions for you</h3>
          <p className="mb-4 max-w-prose text-sm text-soft">Proposals of a model.</p>
          <ul className="space-y-6">
            {decisions.map(({ question, options, recommendation }, index) => (
              <li key={index} className="max-w-prose space-y-2">
                <p className="font-semibold">{question}</p>
                <dl className="space-y-2">
                  {options.map(({ name, gains, costs }, at) => (
                    <div key={at}>
                      <dt className="font-medium">{name}</dt>
                      <dd>For it: {gains}</dd>
                      <dd>Against it: {costs}</dd>
                    </div>
                  ))}
                </dl>
                <p>Recommended: {recommendation}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h3 className="mb-1">Structure</h3>
        <p className="mb-4 max-w-prose text-sm text-soft">
          Counted by the platform from the import lines of {counted(structure.files, 'source file')}{' '}
          with {structure.lines.toLocaleString()} lines, without tests.
        </p>
        <Table
          label="Components and what they use"
          headings={['Component', 'Files', 'Lines', 'Imports from']}
        >
          {structure.components.map(({ name, files: count, lines, uses }) => (
            <Row
              key={name}
              cells={[
                <code key="name">{name}</code>,
                count,
                lines,
                uses.map((use) => `${use.name} (${use.imports})`).join(', ') || 'nothing',
              ]}
            />
          ))}
        </Table>
        {structure.unlisted > 0 && (
          <p className="mt-2 text-sm text-soft">
            {counted(structure.unlisted, 'smaller component')} not listed.
          </p>
        )}
        <div className="mt-6 space-y-6">
          {circles.length ? (
            <Bullets
              title="Circles: each of these needs the others"
              items={circles.map((circle) => circle.join(', '))}
            />
          ) : (
            <p>No circles between files or components were found.</p>
          )}
          <Bullets
            title="Needed by the most files"
            items={structure.mostNeeded.map(({ path, by }) => `${path}: ${by}`)}
          />
          <Bullets
            title="Largest files"
            items={structure.largest.map(
              ({ path, lines }) => `${path}: ${lines.toLocaleString()} lines`,
            )}
          />
        </div>
        <details className="mt-6">
          <summary className="cursor-pointer">Diagram for your documentation (Mermaid)</summary>
          <pre
            tabIndex={0}
            role="region"
            aria-label="Diagram as Mermaid text"
            className="mt-3 overflow-auto rounded-md border border-line p-3 font-mono text-sm"
          >
            {report.diagram}
          </pre>
        </details>
      </section>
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
