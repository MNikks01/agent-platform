'use client';
import { useState } from 'react';
import { Budget } from '../../../../components/budget.tsx';
import { DayChart } from '../../../../components/day-chart.tsx';
import { controlClass, Failure, Field, Loading, Table } from '../../../../components/ui.tsx';
import { dollars } from '../../../../lib/format.ts';
import { useAgentName, useUsage } from '../../../../lib/queries.ts';

const PERIODS = [7, 30, 90, 365];

export default function Usage() {
  const [days, setDays] = useState(30);
  const { data, error } = useUsage(days);
  const nameOf = useAgentName();
  return (
    <>
      <h1 className="mb-6">Usage and costs</h1>
      <div className="mb-10 max-w-60">
        <Field label="Period">
          {(ids) => (
            <select
              {...ids}
              value={days}
              onChange={({ target }) => setDays(Number(target.value))}
              className={controlClass}
            >
              {PERIODS.map((period) => (
                <option key={period} value={period}>
                  Last {period} days
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <Failure error={error} />
      {!data && !error && <Loading />}
      {data && (
        <div className="space-y-14">
          <div className="grid gap-12 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <DayChart
              title="Estimated cost per day"
              days={data.days.map(({ day, estimatedCostUsd: value }) => ({ day, value }))}
              format={({ value }) => dollars(value)}
            />
            <Budget spent={data.spentThisMonthUsd} />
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
                      row.agentId === null ? 'Agents your role may not see' : nameOf(row.agentId),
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
          </section>
        </div>
      )}
    </>
  );
}

const Row = ({ cells }: { cells: (string | number)[] }) => (
  <tr className="border-b border-line">
    {cells.map((cell, index) => (
      <td key={index} className={`py-3 pr-4 ${index ? 'whitespace-nowrap' : 'font-semibold'}`}>
        {cell.toLocaleString()}
      </td>
    ))}
  </tr>
);
