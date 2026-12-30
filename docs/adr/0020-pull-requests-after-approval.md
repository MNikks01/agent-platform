# 20. Pull requests after approval of the exact patch

Status: accepted, 30 December 2026. Builds on [ADR 19](0019-a-github-app-for-each-workspace.md).

**Context.** Software Engineering returned a patch, and a person had to apply it. It should open the pull request itself, without
getting a way to push what nobody has seen.

**Decision.** A person asks for it when starting the run. The model never can, and neither can the supervisor.

- Before any work the run checks that the App may write there and that the named branch exists.
- Only a patch whose tests passed in a fresh copy is offered. The approval holds the repository, commit, branch, title, text and
  patch, and covers nothing else.
- After approval the patch is applied to another fresh copy, in which nothing is run. The worker reads the changed files from there.
- The worker creates a branch at the tested commit, adds one commit through GitHub's API, and opens the pull request. The key that may
  write stays in the worker. GitHub refuses the commit if the branch has moved.
- The name of the branch comes from the call. If the worker dies in between, the repeated call finds its own branch and pull request.
- CI workflows, links, binary files and files that can be run are refused.

**Alternatives.** `git push` from the sandbox is simpler, but would put a key that may write next to code of strangers. A second sign-in
of the person would show their name on the commit, and needs one App for the whole platform, which ADR 19 decided against.

**Consequences.** The commit carries the name of the App. The pull request does not say who approved: the audit log does. CI of the
repository runs the code before anybody merges it, so the approval is the moment to read it. If GitHub fails halfway, a branch can be
left over, and the report names it.
