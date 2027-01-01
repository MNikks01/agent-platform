'use client';
import { useState } from 'react';
import { Bars } from '../../../../components/charts/bars.tsx';
import { Panel } from '../../../../components/charts/figure.tsx';
import { Budget } from '../../../../components/budget.tsx';
import { DayChart } from '../../../../components/day-chart.tsx';
import { Period } from '../../../../components/period.tsx';
import { Failure, Loading, PageHead, Row, Table } from '../../../../components/ui.tsx';
import { dollars } from '../../../../lib/format.ts';
import { useAgentName, useUsage } from '../../../../lib/queries.ts';

const compact = (value: number) =>
  new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value);

export default function Usage() {
  const [days, setDays] = useState(30);
  const { data, error } = useUsage(days);
  const nameOf = useAgentName();
  const unanswered = data?.models.reduce((all, row) => all + row.unanswered, 0) ?? 0;
  const agentName = (agentId: string | null) =>
    agentId === null ? 'Agents your role may not see' : nameOf(agentId);
  const paid = data?.agents.filter((row) => row.estimatedCostUsd) ?? [];
  return (
    <>
      <PageHead title="Usage and costs">
        What the models read and wrote, and what that costs.
      </PageHead>
      <Period days={days} onChange={setDays} />
      <Failure error={error} />
      {!data && !error && <Loading shape="charts" />}
      {data && (
        <div className="space-y-12">
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
            <DayChart
              title="Estimated cost per day"
              days={data.days.map(({ day, estimatedCostUsd: value }) => ({ day, value }))}
              format={({ value }) => dollars(value)}
              tick={dollars}
              line
            />
            <Budget spent={data.spentThisMonthUsd} />
            {paid.length > 0 && (
              <Panel title="Where the money went" note="Estimated cost by agent">
                <Bars
                  rows={paid
                    .toSorted((a, b) => (b.estimatedCostUsd ?? 0) - (a.estimatedCostUsd ?? 0))
                    .map(({ agentId, estimatedCostUsd }) => ({
                      name: agentName(agentId),
                      text: dollars(estimatedCostUsd),
                      parts: [
                        { name: 'Estimated cost', value: estimatedCostUsd ?? 0, tone: 'main' },
                      ],
                    }))}
                  format={dollars}
                />
              </Panel>
            )}
            {data.models.length > 0 && (
              <Panel title="Tokens by model">
                <Bars
                  legend
                  rows={data.models.map(({ model, inputTokens, outputTokens }) => ({
                    name: model,
                    text: compact(inputTokens + outputTokens),
                    parts: [
                      { name: 'Read', value: inputTokens, tone: 'main' },
                      { name: 'Written', value: outputTokens, tone: 'light' },
                    ],
                  }))}
                  format={compact}
                />
              </Panel>
            )}
          </div>
          <section aria-labelledby="by-agent">
            <h2 id="by-agent" className="mb-2">
              By agent
            </h2>
            {data.agents.length ? (
              <Table
                label="By agent"
                headings={['Agent', 'Runs', 'Finished', 'Failed', 'Tokens', 'Estimated cost']}
              >
                {data.agents.map((row) => (
                  <Row
                    key={row.agentId}
                    cells={[
                      agentName(row.agentId),
                      row.runs,
                      row.completed,
                      row.failed,
                      row.tokens,
                      dollars(row.estimatedCostUsd),
                    ]}
                  />
                ))}
              </Table>
            ) : (
              <p className="text-soft">Nothing ran in this period.</p>
            )}
          </section>
          <section aria-labelledby="by-model">
            <h2 id="by-model" className="mb-2">
              By model
            </h2>
            {data.models.length ? (
              <Table
                label="By model"
                headings={['Model', 'Calls', 'Tokens read', 'Tokens written', 'Estimated cost']}
              >
                {data.models.map((row) => (
                  <Row
                    key={row.model}
                    cells={[
                      row.model,
                      row.calls,
                      row.inputTokens,
                      row.outputTokens,
                      dollars(row.estimatedCostUsd),
                    ]}
                  />
                ))}
              </Table>
            ) : (
              <p className="text-soft">No model was asked in this period.</p>
            )}
            {unanswered > 0 && (
              <p className="mt-4 max-w-prose text-soft">
                {unanswered === 1 ? 'One call has' : `${unanswered} calls have`} no answer: still
                running, or lost. The costs count the most that such a call can cost.
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
