'use client';
import type { AgentEvaluations } from '@platform/contracts';
import { Bars } from '../../../../components/charts/bars.tsx';
import { Panel } from '../../../../components/charts/figure.tsx';
import { Bullets, Fact, Failure, Loading, PageHead } from '../../../../components/ui.tsx';
import { caseRows, changes, passed, toolUse, type Result } from '../../../../lib/evaluations.ts';
import { counted, dollars, when } from '../../../../lib/format.ts';
import { useEvaluations } from '../../../../lib/queries.ts';

const SHOWN = 6;

export default function Evaluations() {
  const { data, error } = useEvaluations();
  const tested = (data ?? []).flatMap(({ name, runs: [newest] }) =>
    newest ? [{ name, newest }] : [],
  );
  return (
    <>
      <PageHead title="Test results">
        Each agent works through invented cases with a real AI model, and code checks its answers. A
        case that was tried several times counts as passed only if it passed every time. The results
        come with this version of the product. They say nothing about your own runs.
      </PageHead>
      <Failure error={error} />
      {!data && !error && <Loading shape="charts" />}
      {tested.length > 0 && (
        <Panel title="Newest test of each agent" className="mb-12">
          <Bars
            legend
            rows={tested.map(({ name, newest }) => ({
              name,
              text: `${passed(newest)} of ${newest.cases.length}`,
              parts: [
                { name: 'Passed every time', value: passed(newest), tone: 'main' },
                {
                  name: 'Not every time',
                  value: newest.cases.length - passed(newest),
                  tone: 'bad',
                },
              ],
            }))}
            format={(value) => counted(value, 'case')}
          />
        </Panel>
      )}
      <div className="space-y-14">
        {data?.map((agent) => (
          <Agent key={agent.agentId} {...agent} />
        ))}
      </div>
    </>
  );
}

function Agent({ agentId, name, runs }: AgentEvaluations) {
  const [newest] = runs;
  return (
    <section aria-labelledby={agentId}>
      <h2 id={agentId}>{name}</h2>
      {newest ? (
        <Results name={name} runs={runs} newest={newest} />
      ) : (
        <p className="mt-2 text-soft">Not tested with a real model yet.</p>
      )}
    </section>
  );
}

function Results({
  name,
  runs,
  newest,
}: {
  name: string;
  runs: AgentEvaluations['runs'];
  newest: AgentEvaluations['runs'][number];
}) {
  const failed = newest.cases.filter(({ problems }) => problems.length);
  const changed = changes(runs);
  const shown = runs.slice(0, SHOWN);
  const tools = toolUse(newest);
  return (
    <div className="mt-4 space-y-8">
      <dl className="flex flex-wrap gap-x-10 gap-y-4">
        <Fact name="Passed">
          <span className={`font-semibold ${failed.length ? 'text-bad' : 'text-good'}`}>
            {passed(newest)} of {newest.cases.length}
          </span>
        </Fact>
        <Fact name="Model">
          <span className="break-all">{newest.model}</span>
        </Fact>
        <Fact name="Tested">{when(newest.finishedAt)}</Fact>
        <Fact name="Cost">
          {dollars(newest.costMicroUsd === null ? null : newest.costMicroUsd / 1_000_000)}
        </Fact>
        {tools && (
          <Fact name="Tool calls">
            {tools.calls}, of which {tools.failed} failed and {tools.repeated} were repeated
          </Fact>
        )}
        <Fact name="Code">
          <span className="font-mono">{newest.commit}</span>
        </Fact>
        <Fact name="Agent version">{newest.agentVersion}</Fact>
        <Fact name="Prompts">
          <Versions of={newest.prompts} />
        </Fact>
        <Fact name="Test cases">
          <Versions of={newest.dataset === null ? null : [newest.dataset]} />
        </Fact>
      </dl>
      {failed.map(({ name: title, problems }) => (
        <Bullets key={title} title={`Failed: ${title}`} items={problems} />
      ))}
      {changed && (
        <p className="max-w-prose text-soft">
          Compared with the last test with this model:{' '}
          {changed.sameCases
            ? 'the test cases are the same'
            : 'the test cases are not known to be the same, so compare with care'}
          {changed.newPrompts !== null &&
            (changed.newPrompts ? ', and the prompts changed' : ', and so are the prompts')}
          .
        </p>
      )}
      <Bullets title="Worse than the last test with this model" items={changed?.broken ?? []} />
      <Bullets title="Better than the last test with this model" items={changed?.fixed ?? []} />
      <div
        className="overflow-x-auto"
        tabIndex={0}
        role="group"
        aria-label={`Cases of ${name}, newest test first`}
      >
        <table className="border-separate border-spacing-x-1 border-spacing-y-1 text-left">
          <thead className="text-sm text-soft">
            <tr className="align-bottom">
              <th scope="col" className="min-w-56 py-2 pr-8 font-normal">
                Case
              </th>
              {shown.map((run) => (
                <th key={run.finishedAt} scope="col" className="max-w-48 px-3 py-2 font-normal">
                  <span className="block whitespace-nowrap">{when(run.finishedAt)}</span>
                  <span className="block break-words">{run.model.split('/').at(-1)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {caseRows(shown).map((row) => (
              <tr key={row.name}>
                <th scope="row" className="py-1 pr-6 font-normal first-letter:uppercase">
                  {row.name}
                </th>
                {row.results.map((result, index) => (
                  <td key={index} className="rounded-md bg-panel px-3 py-1.5 whitespace-nowrap">
                    <Mark result={result} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {runs.length > SHOWN && (
        <p className="text-sm text-soft">
          The newest {SHOWN} of {runs.length} tests are shown.
        </p>
      )}
    </div>
  );
}

/** Short fingerprints: another one means that something changed. */
function Versions({ of }: { of: string[] | null }) {
  if (!of) return <span className="text-soft">Not recorded</span>;
  return <span className="font-mono">{of.join(' ')}</span>;
}

function Mark({ result }: { result: Result | undefined }) {
  if (!result) return <span className="text-soft">Not in this test</span>;
  const { ok, tries, passed } = result;
  if (tries && passed) {
    return (
      <span className={ok ? 'text-good' : 'font-semibold text-wait'}>
        <span aria-hidden>{ok ? '✓' : '~'}</span> Passed {passed} of {tries} times
      </span>
    );
  }
  return ok ? (
    <span className="text-good">
      <span aria-hidden>✓</span> Passed
    </span>
  ) : (
    <span className="font-semibold text-bad">
      <span aria-hidden>✕</span> Failed
    </span>
  );
}
