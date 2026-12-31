# 17. A restart is the first change an agent makes

Status: accepted, 29 December 2026.

**Context.** The owner asked for changes after approval, such as restarting a service. Until now no agent could
change a customer's system. Approvals, modes and the question how an interrupted change ended existed already.

**Decision.** DevOps can restart one deployment, stateful set or daemon set.

- A person names the workload when starting the run. No model proposes or chooses it.
- It has a connection of its own, `kubernetes_changes`, for the same address. The platform refuses to use it with the
  sign-in details of the connection for reading.
- The approval covers the uid and the generation of the workload. If somebody changes it in between, nothing happens.
- The patch sets two annotations on the pod template: the time, as `kubectl rollout restart` does, and the key of the
  call. After a crash that key shows whether the restart was made. It is never sent twice on a guess.
- Success is what the cluster says afterwards, not that the patch was accepted.

**Alternatives.** Deleting pods needs the right to delete, and leaves a gap where a rollout does not. Letting the model
propose restarts would put text from logs one step before a change. One connection for both would mean that every run
which only reads holds a key that can change things.

**Consequences.** Kubernetes has no right for restarts alone. The account may patch workloads, so whoever steals its
token can change them in other ways. The code sends only this one patch. A restart cannot be taken back; the old pods
are gone. The next change, such as going back a revision, follows the same path.
