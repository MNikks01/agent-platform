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
gh pr create --base main --head development --title "chore(release): v0.2.0"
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

| Stage in CI | What runs                                                                             |
| ----------- | ------------------------------------------------------------------------------------- |
| 1           | Branch and commit rules. Format, lint, types, unit tests, migrations. Security scans. |
| 2           | Integration tests with coverage limits. Agent tests in containers.                    |
| 3           | Production images, browser and accessibility tests, image scan.                       |
| 4           | On `main` only: publish the images and write the release.                             |

Run most of it locally with `pnpm check`. Agent quality is measured apart, because it calls paid models:
`pnpm eval:research` and `pnpm eval:engineering`.

GitHub does not enforce any of this on a private repository on the free plan: it shows a failed check but
still allows the merge. Do not merge while a check is red.
