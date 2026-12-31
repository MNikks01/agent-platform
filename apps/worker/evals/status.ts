import { gate, PROGRAMS } from './gate.ts';

/** `pnpm eval:status`: which agents may be released, with which models they were tested, and what to run. */
const agents = gate();
for (const { id, name, version, runs, problems } of agents) {
  const models = new Set(
    runs.filter(({ agentVersion }) => agentVersion === version).map(({ model }) => model),
  );
  process.stdout.write(`${problems.length ? 'STOP' : 'ok  '} ${name}, version ${version}\n`);
  process.stdout.write(`       tested with ${[...models].join(', ') || 'no model'}\n`);
  for (const problem of problems) process.stdout.write(`       ${problem}\n`);
  if (problems.length) process.stdout.write(`       run: pnpm eval:${PROGRAMS[id]}\n`);
}
process.exitCode = agents.some(({ problems }) => problems.length) ? 1 : 0;
