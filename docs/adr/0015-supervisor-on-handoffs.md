# 15. The supervisor is an agent on top of handoffs

Status: proposed, 28 December 2026. Accepted when the owner merges it. The owner asked for a supervisor as a shared
capability, not as an unrestricted agent.

**Decision.** The supervisor is an ordinary agent whose only tools are handoffs to other agents. A model proposes the
parts of the work, and code decides whether they can be carried out: known agents, input that the agent accepts, no
circle, at most three parts, and only addresses that stand in the person's task. The parts run one after another. What
one agent reports can change the wording of the next request, never where that agent works. An agent that sends its request outside, such
as Deep Research, gets no report of another part at all, because private data could leave in the wording. Each finding
of the joint report has to point to passages of the reports. Since version 4 code numbers them, the model names the numbers,
and code puts in the words.

Since version 4 the runtime itself refuses to ask an agent outside once any run of the same request belongs to an agent that
reads private data. Every agent declares both (`data` in its definition), and code compares them. It goes by the kind of
agent and not by the text, so it also refuses requests that would have been harmless.

Otherwise the runtime did not change. Depth, number, circles, repetition, the shared limits in tokens and dollars, deadlines,
cancelling, rights and modes already apply to every handoff, and so to the supervisor.

**Alternatives.** An engine for graphs of work in the runtime would add states, storage and recovery that three parts
in a row do not need. Working in parallel would need budgets that are reserved in advance, because the present ones
are what is left after the last part. Nothing measured says yet that it is worth it. A supervisor that changes its plan
while it works would be harder to limit and to explain.

**Consequences.** Security Analyst cannot be asked, because the registry refuses an agent whose runs would show results
to people who may not see them. A plan is not changed when a report brings a surprise; the person starts again with
what is known. A new agent is one more line in the list of agents.
