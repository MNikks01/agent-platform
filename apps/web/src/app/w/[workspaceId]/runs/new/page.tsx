'use client';
import { useState } from 'react';
import { Abilities, StartRun } from '../../../../../components/start-run.tsx';
import { controlClass, Failure, Field, Loading, PageHead } from '../../../../../components/ui.tsx';
import { useAgents } from '../../../../../lib/queries.ts';

export default function NewRun() {
  const agents = useAgents();
  const [chosen, setChosen] = useState<string>();
  const agent = agents.data?.find((a) => a.id === chosen) ?? agents.data?.[0];
  if (!agent) return agents.error ? <Failure error={agents.error} /> : <Loading shape="page" />;
  return (
    <>
      <PageHead title="Start a run" />
      <div className="grid items-start gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,38rem)_minmax(0,1fr)]">
        <div className="panel">
          <StartRun agent={agent}>
            <Field label="Agent" hint={agent.description}>
              {(ids) => (
                <select
                  {...ids}
                  value={agent.id}
                  onChange={(event) => setChosen(event.target.value)}
                  className={controlClass}
                >
                  {agents.data?.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </StartRun>
        </div>
        <Abilities agent={agent} />
      </div>
    </>
  );
}
