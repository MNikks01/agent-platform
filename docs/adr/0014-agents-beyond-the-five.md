# 14. Agents beyond the five

Status: proposed, 28 December 2026. Accepted when the owner merges it. The owner asked for a look at three more
capabilities, architecture review, test engineering and cloud costs, and not to add agents only to have more.

**Decision.** Architecture Review is an agent of its own. It answers another question than a code review: how the
whole is built, not whether a change is right. Its report has a structure that code measures, and decisions with
options. All its tools only read, so it can be allowed where Software Engineering is not. Test engineering stays in
Software Engineering, because writing tests needs the same sandbox, tools, checks and report as a fix. Cloud costs
belong to DevOps, once there is billing data to read. Without that an agent could only guess.

What both repository agents need is in the shared folder: the sandbox interface, the tools, hiding secrets, finding
passages and shortening a conversation. Neither agent knows the other.

**Alternatives.** A third kind of review in Software Engineering would mix two reports and two instructions in one
agent, and give a review that only reads all the tools that write. Three new agents would be easy to list, but two of
them would be existing agents with another instruction.

**Consequences.** There is one more agent to evaluate whenever models or instructions change. A change to the shared
repository tools affects two agents. The loop in which a model asks for tools is written twice, in about sixty lines
each, as the two differ in what they offer and how they end. A third one would be the time to share it.
