# Runbook: Software Engineering

Finds and fixes a fault, makes a change, or reviews a repository or a branch. It hands over a patch, or opens a
pull request after approval.
What is the same for all agents is in the [overview](README.md).

## Operate

Give the address of a repository, what to do, and a branch or commit if it is not the default one. If the
project has no lock file or an unusual setup, give the commands for installing and testing. A review runs nothing of
the repository.

With **Open a pull request** the run stops at the end and shows the exact change under Approvals. See
[Pull requests](#pull-requests).

Before you use a patch, read `verified`, `reproduced` and `warnings` in the report. `verified` means that the tests
passed in a second, fresh sandbox. It does not mean that the change is right.

## Integrations

- **A sandbox service:** E2B. Required.
- **Git repositories on github.com.** Public ones need nothing. For private ones [connect a GitHub App](#private-repositories).
- **osv.dev** for known vulnerabilities. Without it the report says that packages were not checked.

### Private repositories

Each workspace connects a GitHub App of its own. It costs nothing.

1. On GitHub open Settings, Developer settings, GitHub Apps, **New GitHub App**. For an organisation start in its settings.
2. Give it a name and any address as the homepage. Turn **Webhook, Active** off.
3. Under Repository permissions set **Contents** to **Read-only**. GitHub adds Metadata by itself. Nothing else is needed.
4. Choose **Only on this account** and create it. Copy the **App ID** from the next page.
5. Under Private keys choose **Generate a private key**. A `.pem` file is downloaded.
6. Choose **Install App**, then your account, then **Only select repositories**, and select them.
7. The address of the page that follows ends with a number. That is the **Installation ID**.
8. In the platform open Settings, Connected systems, **Connect GitHub**, and paste the three. The check says whether they fit.
   Then delete the `.pem` file, or keep it in a password manager.

Everybody who may start runs in the workspace can then have these repositories read, and parts of the code go to the
model provider. Free models may keep what they receive, so do not use them for private code. To take the right back, remove
the connection here or uninstall the App on GitHub. Both work at once.

### Pull requests

1. Give the GitHub App two permissions more: **Contents: Read and write** and **Pull requests: Read and write**. GitHub then
   asks you to accept them for the installation.
2. Set the mode of Software Engineering to **Controlled** on its page. In every other mode the run hands over its patch and says
   that no pull request was opened.
3. Start a fix or a change with **Open a pull request**. The branch you name is where the pull request goes.

At the start the run checks the rights and the branch. When the tests pass in a fresh copy, it waits up to 24 hours for approval
of exactly this patch, title and text. After that it makes a new branch, `agent-platform/…`, with one commit, and opens the pull
request. It never merges, and never pushes to a branch that exists. If somebody rejects it, the patch is still in the report.

**CI runs the code of a pull request**, with whatever secrets it has for branches of the repository itself. So read the
patch before you approve, and not only afterwards. Changes to CI workflows, links, binary files and files that can be run are refused.

## Permissions

`execution:run` to start, `execution:read` to read reports. The tools work on a copy in the sandbox:

- Reading: `repository.open`, `repository.compare`, `repository.locate`, `repository.search`, `repository.read`,
  `repository.diff`, `repository.untested`, `packages.check`
- Working in the copy: `repository.install`, `repository.test`, `repository.edit`, `repository.write`,
  `repository.verify`
- Protecting and tidying: `repository.isolate`, `repository.close`

Outside the sandbox: `repository.base` looks up the branch for a pull request, and `repository.propose` opens it, always after
approval.

In the mode `ADVISORY` or stricter only reviews work, because a fix has to install and test.

## Configuration

`E2B_API_KEY`, or `VERCEL_SANDBOX_TOKEN` with `VERCEL_SANDBOX_TEAM_ID` and `VERCEL_SANDBOX_PROJECT_ID`, in the worker's `.env`. The platform's other keys never reach the sandbox. Model and limits: the
agent's settings. A run can take up to 50 minutes and 1.5 million tokens, so set a limit in dollars first.

Vercel's free plan ends a sandbox after 45 minutes, so a longer run stops with `SANDBOX_GONE`. Make an
empty project for it, with `npx vercel project create NAME`, and a token whose scope is only that project, with an end date.
A token for the whole team could also change websites there. On a paid plan, Vercel charges for what is used.

## Common failures

| Code                                                                                | Meaning                                                                                            | Do                                                                                |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `NOT_CONFIGURED`                                                                    | No key for the sandbox service                                                                     | Set up a sandbox service, deploy the same version                                 |
| `SANDBOX_KEY_REJECTED`, `SANDBOX_LIMIT`                                             | The service refuses the key, or the plan has no room                                               | Replace the key; wait for other runs, or change the plan                          |
| `SANDBOX_GONE`                                                                      | The sandbox ended before the run did                                                               | Start again                                                                       |
| `NETWORK_STILL_OPEN`                                                                | The sandbox could still reach the internet. It was removed                                         | **Turn the agent off** and escalate. Do not start again                           |
| `REPOSITORY_FAILED`                                                                 | The repository, branch or commit cannot be read                                                    | Check the address. A private one must be selected in the GitHub App               |
| `CHANGE_NOT_ALLOWED`, `BRANCH_TAKEN`, `SYSTEM_FAILED`, `SYSTEM_UNREACHABLE`         | The pull request was not opened. The patch is in the report                                        | Look for a left-over branch on GitHub, apply the patch yourself                   |
| `NOT_CONNECTED`, `NOT_A_BRANCH`                                                     | A pull request was asked for, but no App covers the repository, or it was to go to a tag or commit | Connect the App, name a branch                                                    |
| `SIGN_IN_REJECTED`, `NOT_INSTALLED`, `NOT_PERMITTED`, `SUSPENDED`, `KEY_UNREADABLE` | GitHub does not accept the App as it was connected                                                 | Compare the three values, the permissions, and whether the App is still installed |
| `INSTALL_FAILED`                                                                    | Dependencies did not install                                                                       | Give the right command. Packages from private registries do not work              |
| `NO_TEST_COMMAND`                                                                   | No tests were recognised                                                                           | Give the test command                                                             |
| `NOTHING_CHANGED`                                                                   | A review found no difference to the other branch                                                   | Check the name of the branch                                                      |
| `CHANGE_TOO_LARGE`, `PATCH_TOO_LARGE`, `FILE_TOO_LARGE`                             | Too much for one run                                                                               | Split the task, or review a smaller part                                          |
| `PASSAGE_NOT_UNIQUE`, `SEARCH_FAILED`, `NOT_FOUND`, `SECRET_HIDDEN`                 | A call of the model did not fit. The run goes on                                                   | Nothing                                                                           |
| `STRUCTURE_FAILED`                                                                  | The imports could not be listed. The run goes on without the untested files                        | Nothing                                                                           |
| `ADVISORIES_FAILED`                                                                 | osv.dev did not answer. The run goes on                                                            | Check new packages yourself                                                       |

## Troubleshooting

- **The patch is marked as not working:** open the last test output in the run. Often the tests failed before the
  change too, which the first test run shows.
- **"The tests are unsteady":** without any change they passed once and failed once. Repair that first, for example by
  giving the agent the unsteady test as its task.
- **`reproduced` is false:** the changed tests also pass without the change, so they do not prove the fix.
- **The run ends at the turn limit:** describe the fault more precisely, with the file or the failing test.

## Recovery

Without a pull request nothing outside the sandbox changes, so starting again is safe. If a pull request failed halfway, the report
names the branch that may be left over: look at it on GitHub and delete it. A new run makes a new branch. A run that ends early leaves its sandbox to end by
itself within an hour. It can also be ended in the E2B dashboard.

## Known limitations

It cannot merge. It
installs what the project's lock file or your command says. Hidden faults in tests that already pass stay hidden.

## Monitoring

Under Performance: the time of `repository.install` and `repository.test`, and the share of runs that reach their
limits. Watch the cost for a finished run more closely than with the other agents.

## Escalation

`NETWORK_STILL_OPEN`, or anything that suggests that code left the sandbox: treat it as a security incident, turn the
agent off, and tell whoever runs the server at once. Everything else as in the [overview](README.md#escalation).
