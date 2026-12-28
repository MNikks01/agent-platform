# 11. Agents are modules with queues of their own

Status: accepted, 28 December 2026. The owner asked for agents that can be read, and later separated and scaled,
one by one.

**Decision.** Everything that belongs to one agent is in folders with its name: workflow, evaluation set, report
format, adapters and web view. Agents may use `shared`, never each other, and the linter enforces it. Two files know all agents:
`packages/agents/src/index.ts` and `apps/web/src/agents/index.tsx`. Each agent has its own queue, and
`WORKER_AGENTS` chooses whose runs a worker takes.

**Alternatives.** A service or a package for each agent would repeat builds, settings and deployments five
times, and nothing measured needs that. The agents would still share the database, the approvals and the
audit log. One queue for all, with workers that put back what is not theirs, would waste work and let one busy
agent delay the rest.

**Consequences.** One agent can get more workers through a setting alone, from the same image.
`WORKER_CONCURRENCY` now counts for each agent. Its default went from 5 to 2, so a worker for all six agents (the
diagnostic one included) holds at most 12 runs. There is no limit over all agents: a worker that took runs and let them wait
for a free place would keep them from another worker that is idle. An agent without any worker leaves its runs waiting. Moving an agent into its own service later means
moving its folders and giving that service the registry entry; the web app stays one app.
