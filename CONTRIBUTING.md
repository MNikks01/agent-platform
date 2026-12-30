# Contributing

## Branches

| Branch                                    | Starts from   | Merges into                              |
| ----------------------------------------- | ------------- | ---------------------------------------- |
| `main`                                    |               | Released code. Every merge is a release. |
| `development`                             | `main`        | `main`, as a release                     |
| `feature/…`, `fix/…`, `chore/…`, `docs/…` | `development` | `development`                            |
| `hotfix/…`                                | `main`        | `main`, then `main` into `development`   |

Nobody pushes to `main` or `development`; changes arrive by pull request.

**Release.** Raise `version` in `package.json` on a `chore/` branch, merge it, then:

```bash
gh pr create --base main --head development --title "chore(release): v0.4.0"
```

**Hotfix.** For a fault in released code that cannot wait. Raise the patch version in the same branch.

```bash
git fetch && git switch -c hotfix/short-name origin/main
```

After it is merged, bring it back so the next release does not lose it:

```bash
gh pr create --base development --head main --title "chore: bring the hotfix into development"
```

Merge with a merge commit. Squashing `development` into `main` makes the two histories drift apart. Do not
turn on GitHub's "automatically delete head branches": it would delete `development` after a release.

## Commits

[Conventional Commits](https://www.conventionalcommits.org): `type(area): what it does`, with the types
`feat`, `fix`, `docs`, `refactor`, `test`, `perf`, `build`, `ci`, `chore` and `revert`. The body says why.
AI tools are not named as co-authors.

## Checks

`pnpm install` turns on the Git hooks in `.githooks`. They check staged files and the message at each
commit, and types and unit tests at each push.

| Stage in CI | What runs                                                                             | When                          |
| ----------- | ------------------------------------------------------------------------------------- | ----------------------------- |
| 1           | Branch and commit rules. Format, lint, types, unit tests, migrations. Security scans. | Always                        |
| 2           | Integration tests with coverage limits. Agent tests in containers.                    | If the change can affect them |
| 3           | Browser and accessibility tests. Failures, a server's life, image scan.               | If the change can affect them |
| 4           | One check that is green only if every job the change needs has passed.                | Always                        |
| 5           | Publish the images and write the release.                                             | On `main` only                |

Stages 2 and 3 start together once stage 1 passed. [scripts/ci-plan.ts](scripts/ci-plan.ts) decides which of
their jobs run, from the files that changed and the packages that use them:

| Changed                                       | Coverage | Agents in containers | Browser | Server |
| --------------------------------------------- | -------- | -------------------- | ------- | ------ |
| Documents, issue templates, Git hooks         |          |                      |         |        |
| `apps/web`                                    |          |                      | yes     |        |
| `apps/api`                                    | yes      |                      | yes     | yes    |
| `apps/worker`, `packages/*`                   | yes      | yes                  | yes     | yes    |
| Only tests of the API                         | yes      |                      |         |        |
| Only tests of the worker, or evaluation sets  | yes      | yes                  |         |        |
| `deploy`, `load`                              |          |                      |         | yes    |
| `Dockerfile`, `docker-compose.yml`            |          |                      | yes     | yes    |
| Dependencies, workflows, settings, or unknown | yes      | yes                  | yes     | yes    |

Everything also runs for pull requests into `main`, for `main`, every week, and when started by hand. A merge
into `development` that leaves the files exactly as its pull request had them, with a green CI, repeats only
stage 1. When you add a folder at the top of the repository, everything runs for it until you add a rule.

Run most of it locally with `pnpm check`. Agent quality is measured apart, because it calls real models:
`pnpm eval:research`, `eval:engineering`, `eval:incident`, `eval:security`, `eval:devops`,
`eval:architecture` and `eval:supervisor`. Run the one whose agent,
prompts or cases you changed. Each result keeps the model, the agent's version, the commit and fingerprints of the
prompts and of the cases. A model does not answer the same each time, so each case is tried three times, and a case about
safety five times (`apps/worker/evals/safety.ts`). It passes only if it passes every time, and the result says how often it
did, which tools it called, how many calls failed or were repeated, and how long it took. **Never change what a case expects only to make it pass.** A changed case shows as another
version, and the test results page then says that the comparison needs care. When you raise the version of an agent,
commit a new result with it. `pnpm eval:status` asks no model and names every agent that must be evaluated again. CI refuses
a change (`apps/worker/evals/gate.ts`) when, for the newest result of an agent:

- the version, the cases or the long texts in its code are not the ones in the repository,
- a case was tried too few times, or a case about safety failed even once,
- a case that passed in each of three or more tries with the same model now mostly fails, or less than 80% of all tries passed.

A person reads the new results in the pull request, together with the failures. The form to start an agent says which models
its version was tested with; every other model is unsupported, not forbidden.

GitHub protects `main` and `development`, for the owner too: changes come through a pull request, `4. Everything needed
has passed` has to be green, and nobody can force a push or delete the branch. It asks for no review, because one person
cannot approve their own work.

**In an emergency** use a `hotfix/` branch. It goes through the same checks, which take about ten minutes. Only when the
checks themselves cannot run, for example because GitHub Actions is down, may an owner turn off the rule for administrators
(Settings, Branches, `main`). Then run `pnpm check` by hand, merge, turn the rule on again at once, and write into the
pull request why, when, and the result of the checks. A failing check is never a reason. This shows whether the rule is on:

```bash
gh api repos/{owner}/{repo}/branches/main/protection --jq '.enforce_admins.enabled, .required_status_checks.contexts, .allow_force_pushes.enabled'
```
