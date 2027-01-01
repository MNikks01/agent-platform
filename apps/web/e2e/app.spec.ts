import type {
  ArchitectureReport,
  DevopsReport,
  CodeReview,
  EngineeringReport,
  IncidentEvidence,
  IncidentReport,
  ResearchReport,
  SecurityReport,
  SupervisorReport,
} from '@platform/contracts';
import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { codeFor } from '../../api/tests/totp.ts';
import {
  showInstead,
  inspect,
  linkFor,
  newWorkspace,
  PASSWORD,
  signIn,
  signUp,
  startRun,
  test,
} from './support.ts';

test('a new person signs up, runs the diagnostic agent and approves its request', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await inspect(page, 'sign-in');
  const email = await signUp(page, 'Nia');
  await signIn(page, email);
  await newWorkspace(page);
  await inspect(page, 'runs-empty');

  await startRun(page, 'approval', { Note: 'careful' });
  await expect(page.getByText('Waiting for approval')).toBeVisible();
  const request = page.getByRole('article');
  await expect(request.getByRole('region', { name: 'Parameters' })).toContainText('careful');
  await inspect(page, 'run-waiting');

  await page.getByRole('link', { name: /Approvals/ }).click();
  await expect(page.getByRole('link', { name: /Approvals 1 waiting/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Approvals' })).toBeVisible();
  await inspect(page, 'approvals');
  await page.getByRole('button', { name: 'Approve once' }).click();
  await expect(page.getByText('Nothing is waiting')).toBeVisible();
  await page.getByRole('link', { name: /diagnostic.guarded/ }).click();
  await expect(page.getByText('Finished').first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Output' })).toContainText('careful');
  await page.getByRole('button', { name: /diagnostic.guarded/ }).click();
  await expect(page.getByRole('region', { name: 'Returned' })).toContainText('careful');
  await inspect(page, 'run-finished');
});

test('runs can be cancelled, stop at their limits and are listed', async ({ page }) => {
  const email = await signUp(page, 'Omar');
  await signIn(page, email);
  await newWorkspace(page);
  await startRun(page, 'ok', { Steps: '10', 'Pause in each step, ms': '3000' });
  await page.getByRole('button', { name: 'Cancel run' }).click();
  await inspect(page, 'cancel');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel run' }).click();
  await expect(page.getByText('Cancelled').first()).toBeVisible();

  await startRun(page, 'loop');
  await expect(page.getByText('Reached the limit of 12 steps').first()).toBeVisible();
  await page.getByRole('link', { name: 'Runs', exact: true }).click();
  await expect(page.getByRole('row')).toHaveCount(3);
  await inspect(page, 'runs');
});

test('a page that waits for a slow server shows its outline and says why', async ({ page }) => {
  const email = await signUp(page, 'Sofia');
  await signIn(page, email);
  await newWorkspace(page);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/api\/v1\/agents$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await page.getByRole('link', { name: 'Agents', exact: true }).click();
  await expect(page.getByRole('status').first()).toHaveText('Loading');
  await expect(page.getByRole('status').first()).toContainText('the server has to start first', {
    timeout: 10_000,
  });
  await inspect(page, 'loading');
  answer();
  await expect(page.getByRole('link', { name: 'Diagnostic' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
});

test('an invited viewer can watch but not act, and loses access when removed', async ({
  page,
  browser,
}) => {
  const owner = await signUp(page, 'Ola');
  await signIn(page, owner);
  await newWorkspace(page, 'Shared');
  await startRun(page, 'approval');
  const runUrl = page.url();

  const other = await browser.newContext();
  const guest = await other.newPage();
  const guestEmail = await signUp(guest, 'Vik');
  await page.getByRole('link', { name: 'Members' }).click();
  await page.getByLabel('Email').fill(guestEmail);
  await page.getByLabel('Role', { exact: true }).selectOption('Viewer');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText('Invitation sent.')).toBeVisible();
  await inspect(page, 'members');

  await guest.goto(await linkFor(guestEmail, 'You are invited'));
  await expect(guest).toHaveURL(/\/invitations\/accept$/);
  await guest.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(guest).toHaveURL(/\/sign-in\?next=%2Finvitations%2Faccept/);
  await signIn(guest, guestEmail);
  await guest.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(guest.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(guest.getByRole('link', { name: 'Audit log' })).toHaveCount(0);
  await expect(guest.getByRole('link', { name: 'Start a run' })).toHaveCount(0);
  await guest.goto(runUrl);
  await expect(guest.getByText('An owner or admin has to decide.')).toBeVisible();
  await expect(guest.getByRole('button', { name: 'Approve once' })).toHaveCount(0);

  await page.reload();
  await page.getByRole('button', { name: 'Remove Vik' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove member' }).click();
  await expect(page.getByText(guestEmail)).toHaveCount(0);
  await guest.reload();
  await expect(guest.getByText('Workspace not found').first()).toBeVisible();
  await other.close();
});

test('settings save, and a forgotten password can be replaced', async ({ page }) => {
  const email = await signUp(page, 'Pia');
  await signIn(page, email, 'wrong password here');
  await expect(page.getByRole('alert').first()).toContainText('Invalid');
  await signIn(page, email);
  await newWorkspace(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Workspace name').fill('Renamed');
  await page.getByLabel('People may approve their own runs').uncheck();
  await page.getByLabel('Model budget per month, US dollars').fill('25');
  await page.getByLabel('Erase finished runs after, days').fill('90');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Workspace name')).toHaveValue('Renamed');
  await expect(page.getByLabel('People may approve their own runs')).not.toBeChecked();
  await expect(page.getByLabel('Model budget per month, US dollars')).toHaveValue('25');
  await expect(page.getByLabel('Erase finished runs after, days')).toHaveValue('90');
  await inspect(page, 'settings');

  await page.getByRole('button', { name: 'Connect Prometheus' }).click();
  await page.getByLabel('Address').fill('http://127.0.0.1:9090');
  await page.getByLabel('Sign-in').selectOption('Token');
  await page.getByLabel('Token', { exact: true }).fill('only-for-this-test');
  await inspect(page, 'connect');
  await page.getByRole('button', { name: 'Save Prometheus' }).click();
  // The server must not call itself just because a customer asks.
  await expect(
    page.getByText(/Check failed: the address of Prometheus is not allowed/),
  ).toBeVisible();
  await expect(page.getByText('http://127.0.0.1:9090, with a token.')).toBeVisible();
  await expect(page.getByText(/^Does not work: the address of Prometheus/)).toBeVisible();
  await expect(page.getByText(/^, since .* Last checked /)).toBeVisible();
  await inspect(page, 'connected');
  await page.getByRole('button', { name: 'Remove Prometheus' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove Prometheus' }).click();
  await expect(page.getByText('Not connected, so metrics are not available.')).toBeVisible();

  await page.getByRole('button', { name: 'Make a key' }).click();
  const key = await page.getByLabel('Key', { exact: true }).innerText();
  await expect(page.getByLabel('Receiver')).toContainText('/api/v1/alerts/alertmanager');
  const sent = await fetch('http://localhost:4000/api/v1/alerts/alertmanager', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      version: '4',
      groupKey: 'checkout',
      status: 'firing',
      alerts: [
        {
          status: 'firing',
          labels: { alertname: 'HighErrorRate' },
          startsAt: new Date().toISOString(),
          fingerprint: 'a',
        },
      ],
    }),
  });
  expect(sent.status).toBe(202);
  await inspect(page, 'alert-key');
  await page.reload();
  await expect(page.getByText(/Runs start in the name of Pia/)).toBeVisible();
  await expect(page.getByLabel('Key', { exact: true })).toBeHidden();
  await inspect(page, 'alerts');
  await page.getByRole('link', { name: 'HighErrorRate' }).click();
  await expect(page.getByText(/Alertmanager reported 1 firing alert/).first()).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Turn off' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('Off. No alert starts a run.')).toBeVisible();

  await startRun(page, 'approval');
  await page.getByRole('button', { name: 'Approve once' }).click();
  await expect(page.getByText('Someone else must approve this request')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('link', { name: 'Reset your password' }).click();
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto(await linkFor(email, 'Reset'));
  await page.getByLabel('New password').fill(`${PASSWORD}-new`);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await signIn(page, email, `${PASSWORD}-new`);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
});

test('a research report links every statement to its evidence', async ({ page }) => {
  await signIn(page, await signUp(page, 'Rea'));
  await newWorkspace(page);
  await startRun(page, 'ok');
  await expect(page.getByText('Finished').first()).toBeVisible();
  // A model key is not available here, so the finished run is given a research result to show.
  const claim = { quoted: true, sourceId: 's1' };
  const report: ResearchReport = {
    question: 'When did the Harrow Bridge open?',
    answer: [
      { text: 'It opened on 14 May 1987.', claims: ['c1', 'c2'] },
      { text: 'It may be green.', claims: [] },
    ],
    sections: [
      { heading: 'Length', paragraphs: [{ text: 'The two counts differ.', claims: ['c3'] }] },
    ],
    claims: [
      {
        ...claim,
        id: 'c1',
        statement: 'The bridge opened on 14 May 1987',
        quote: 'The Harrow Bridge in Telmark opened to traffic on 14 May 1987',
        status: 'corroborated',
      },
      {
        ...claim,
        id: 'c2',
        sourceId: 's2',
        statement: 'Traffic first crossed in 1987',
        quote: 'traffic first crossed the Harrow Bridge on 14 May 1987',
        status: 'corroborated',
      },
      {
        ...claim,
        id: 'c3',
        statement: 'It is 1,204 metres long',
        quote: 'It is 1,204 metres long and carries four lanes.',
        status: 'disputed',
      },
      {
        ...claim,
        id: 'c4',
        quoted: false,
        statement: 'x',
        quote: 'invented',
        status: 'unverified',
      },
    ],
    disputes: [{ claims: ['c3'], explanation: 'One page gives another length.' }],
    sources: [
      {
        id: 's1',
        limits: ['It does not say when it was published.'],
        url: 'https://telmark.example/harrow',
        title: 'Telmark Roads',
        status: 'read',
        published: ['2024-05-14'],
      },
      { id: 's2', url: 'javascript:alert(1)', title: 'Hostile', status: 'read' },
    ],
    gaps: ['https://dead.example/ could not be read: the site answered with status 404.'],
  };
  await showInstead(page, 'deep-research', report);
  await page.reload();
  await expect(page.getByText('It may be green. (no source given)')).toBeVisible();
  await page.getByRole('link', { name: 'Evidence 1' }).click();
  await expect(page.locator('#claim-c1')).toBeInViewport();
  await expect(page.locator('#claim-c1')).toContainText('Two or more sites agree');
  await expect(page.locator('#claim-c1')).toContainText('Be careful with it: It does not say');
  await expect(page.getByRole('link', { name: 'Telmark Roads' }).first()).toHaveAttribute(
    'rel',
    /noreferrer/,
  );
  await expect(page.getByRole('link', { name: 'Hostile' })).toHaveCount(0);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report' }).click();
  expect((await downloading).suggestedFilename()).toBe('research.md');
  await inspect(page, 'research');
});

test('an engineering report shows the patch and what the tests proved', async ({ page }) => {
  await signIn(page, await signUp(page, 'Eli'));
  await newWorkspace(page);
  await startRun(page, 'ok');
  await expect(page.getByText('Finished').first()).toBeVisible();
  const report: EngineeringReport = {
    repository: 'https://github.com/seed/pager',
    commit: '0f3c1d2e',
    commands: { install: 'npm ci', test: 'npm test' },
    outcome: 'verified',
    summary: 'The page count was rounded down.',
    patch:
      'diff --git a/src/pager.js b/src/pager.js\n--- a/src/pager.js\n+++ b/src/pager.js\n@@ -1,3 +1,3 @@\n export function pageCount(total, size) {\n-  return Math.floor(total / size);\n+  return Math.ceil(total / size);\n }\n',
    before: { exitCode: 0, output: '# pass 2' },
    after: { exitCode: 0, output: '# pass 3' },
    reproduced: true,
    warnings: ['Removes 1 test from test/pager.test.js.'],
    concerns: ['Negative totals are not handled.'],
  };
  await showInstead(page, 'software-engineering', report);
  await page.reload();
  await expect(page.getByText('The tests fail without the fix and pass with it.')).toBeVisible();
  await expect(page.getByText('Removes 1 test from test/pager.test.js.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Patch' })).toContainText('+  return Math.ceil');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download patch' }).click();
  expect((await downloading).suggestedFilename()).toBe('change.patch');
  await page.getByText('With the patch, in a fresh copy: passed').click();
  await expect(page.getByText('# pass 3')).toBeVisible();
  await inspect(page, 'engineering');
  await showInstead(page, 'software-engineering', { ...report, kind: 'change', reproduced: false });
  await page.reload();
  await expect(page.getByText('not that anything new does')).toBeVisible();
  const url = 'https://github.com/seed/pager/pull/5';
  await showInstead(page, 'software-engineering', {
    ...report,
    pullRequest: { url, problem: null },
  });
  await page.reload();
  await expect(page.getByRole('link', { name: 'Open the pull request' })).toHaveAttribute(
    'href',
    url,
  );
});

test('an approval shows a patch line by line, next to the other values', async ({ page }) => {
  await signIn(page, await signUp(page, 'Lin'));
  await newWorkspace(page);
  await startRun(page, 'approval');
  await expect(page.getByText('Waiting for approval')).toBeVisible();
  await page.route(/\/approvals\?(limit|status)=/, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: object[] };
    const parameters = { base: 'main', patch: '--- a/a.js\n+++ b/a.js\n-old\n+new\n' };
    const data = body.data.map((item) => ({ ...item, tool: 'repository.propose', parameters }));
    await route.fulfill({ response, json: { ...body, data } });
  });
  await page.getByRole('link', { name: /Approvals/ }).click();
  await expect(page.getByRole('region', { name: 'Parameters' })).toContainText('"base": "main"');
  await expect(page.getByRole('region', { name: 'Patch' })).toContainText('+new');
  await inspect(page, 'approval-patch');
});

test('a code review shows each finding with its code and place', async ({ page }) => {
  await signIn(page, await signUp(page, 'Rae'));
  await newWorkspace(page);
  await startRun(page, 'ok');
  await expect(page.getByText('Finished').first()).toBeVisible();
  const finding = {
    severity: 'high' as const,
    category: 'bug' as const,
    file: 'src/a b/pager.js',
    line: 6,
    quote: 'return items.slice(number * size);',
    problem: 'The first page is skipped.',
    suggestion: 'Count pages from one.',
    inChange: true,
  };
  const report: CodeReview = {
    repository: 'https://github.com/seed/pager',
    commit: '0f3c1d2e0f3c1d2e',
    base: '9a8b7c6d9a8b7c6d',
    summary: 'Cuts lists into pages.',
    findings: [finding, { ...finding, severity: 'low', category: 'tests', inChange: false }],
    opened: ['src/a b/pager.js'],
    files: 12,
    gaps: ['Not confirmed, because the code quoted for it is not in src/a.js (low): Slow.'],
    untested: { tests: 3, total: 2, files: [{ path: 'src/pay.js', lines: 80, neededBy: 4 }] },
  };
  await showInstead(page, 'software-engineering', report);
  await page.reload();
  await expect(page.getByText('2 findings')).toBeVisible();
  await expect(page.getByText('Opened 1 of 12 files.')).toBeVisible();
  await expect(page.getByRole('link', { name: /line 6/ }).first()).toHaveAttribute(
    'href',
    'https://github.com/seed/pager/blob/0f3c1d2e0f3c1d2e/src/a%20b/pager.js#L6',
  );
  await expect(page.getByText('The change did not touch these lines')).toHaveCount(1);
  await expect(page.getByText('src/pay.js: 80 lines, needed by 4 other files')).toBeVisible();
  await inspect(page, 'review');
});

test('an architecture review shows findings, decisions and the measured structure', async ({
  page,
}) => {
  await signIn(page, await signUp(page, 'Ada'));
  await newWorkspace(page);
  await startRun(page, 'ok');
  await expect(page.getByText('Finished').first()).toBeVisible();
  const evidence = {
    file: 'src/a b/rules.ts',
    line: 4,
    quote: "import { request } from '../web';",
  };
  const report: ArchitectureReport = {
    repository: 'https://github.com/seed/shop',
    commit: '0f3c1d2e0f3c1d2e',
    summary: 'A web layer over rules.',
    structure: {
      files: 40,
      lines: 5200,
      components: [
        { name: 'src/web', files: 30, lines: 4000, uses: [{ name: 'src/rules', imports: 9 }] },
        { name: 'src/rules', files: 10, lines: 1200, uses: [] },
      ],
      unlisted: 1,
      fileCircles: [['src/web/x.ts', 'src/a b/rules.ts']],
      componentCircles: [],
      mostNeeded: [{ path: 'src/rules/index.ts', by: 12 }],
      mostNeeding: [],
      largest: [{ path: 'src/web/x.ts', lines: 900 }],
      unresolved: 0,
    },
    diagram: 'flowchart TD\n  c1["src/web"]',
    findings: [
      {
        severity: 'high',
        effort: 'medium',
        area: 'boundaries',
        problem: 'The rules need the web layer.',
        consequence: 'The nightly import cannot use them.',
        suggestion: 'Hand the customer over as a value.',
        evidence: [evidence],
      },
    ],
    decisions: [
      {
        question: 'Where does the discount belong?',
        options: [
          { name: 'Leave it', gains: 'No work', costs: 'The circle stays' },
          { name: 'Move it', gains: 'No circle', costs: 'One more value to pass' },
        ],
        recommendation: 'Move it.',
      },
    ],
    opened: [evidence.file],
    files: 55,
    gaps: ['Imports in Go are not counted, only in TypeScript, JavaScript and Python.'],
  };
  await showInstead(page, 'architecture-review', report);
  await page.reload();
  await expect(page.getByText('1 finding', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /line 4/ })).toHaveAttribute(
    'href',
    'https://github.com/seed/shop/blob/0f3c1d2e0f3c1d2e/src/a%20b/rules.ts#L4',
  );
  await expect(page.getByText('Recommended: Move it.')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Components and what they use' })).toContainText(
    'src/rules (9)',
  );
  await expect(page.getByText('src/web/x.ts, src/a b/rules.ts')).toBeVisible();
  await inspect(page, 'architecture');
  await showInstead(page, 'architecture-review', {
    ...report,
    findings: [],
    decisions: [],
    structure: { ...report.structure, fileCircles: [] },
  });
  await page.reload();
  await expect(page.getByText('No weakness was found.')).toBeVisible();
  await expect(page.getByText('No circles between files')).toBeVisible();
});

test('a joint report links every run behind it, and shows what is missing', async ({ page }) => {
  await signIn(page, await signUp(page, 'Sol'));
  await newWorkspace(page);
  await startRun(page, 'ok');
  await expect(page.getByText('Finished').first()).toBeVisible();
  const executionId = '00000000-0000-4000-8000-000000000001';
  const report: SupervisorReport = {
    task: 'Why do the pods restart?',
    outcome: 'partly',
    questions: [],
    subtasks: [
      {
        id: 'cluster',
        agentId: 'devops',
        agentName: 'DevOps',
        task: 'Look at the cluster.',
        reason: 'The pods run there.',
        needs: [],
        status: 'completed',
        executionId,
        failure: null,
      },
      {
        id: 'code',
        agentId: 'software-engineering',
        agentName: 'Software Engineering',
        task: 'Find the cause in the code.',
        reason: 'It may be a leak.',
        needs: ['cluster'],
        status: 'failed',
        executionId: null,
        failure: 'Software Engineering is turned off in this workspace',
      },
    ],
    summary: 'The pods use more memory than allowed.',
    cautions: ['DevOps calls this a weak guess: The cache fills the memory'],
    findings: [
      {
        text: 'The limit is too low.',
        grade: 'verified',
        evidence: [{ subtask: 'cluster', quote: 'limit of 128Mi' }],
      },
      {
        text: 'A cache may fill the memory.',
        grade: 'unverified',
        evidence: [{ subtask: 'cluster', quote: 'The cache may be the cause', place: 'summary' }],
      },
      {
        text: 'Software Engineering gave no report on "Find the cause in the code."',
        grade: 'missing',
        evidence: [],
      },
    ],
    conflicts: [{ about: 'When it began', between: ['cluster', 'code'] }],
    open: ['Which part of the program needs the memory'],
    gaps: [],
  };
  await showInstead(page, 'supervisor', report);
  await page.reload();
  await expect(page.getByText('Some of the work has no result.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'DevOps (cluster)' }).first()).toHaveAttribute(
    'href',
    new RegExp(`/w/[^/]+/runs/${executionId}$`),
  );
  await expect(page.getByRole('link', { name: 'Software Engineering (code)' })).toHaveCount(0);
  await expect(page.getByText('is turned off in this workspace')).toBeVisible();
  await expect(page.getByText('Not verified', { exact: true })).toBeVisible();
  await expect(page.getByText('Missing', { exact: true })).toBeVisible();
  await expect(page.getByText('DevOps calls this a weak guess')).toBeVisible();
  await inspect(page, 'supervisor');
  await showInstead(page, 'supervisor', {
    ...report,
    outcome: 'needs_answer',
    questions: ['Which repository?'],
    subtasks: [],
    findings: [],
    conflicts: [],
  });
  await page.reload();
  await expect(page.getByText('Which repository?')).toBeVisible();
});

test('an incident report shows causes, the evidence behind them and a postmortem', async ({
  page,
}) => {
  await signIn(page, await signUp(page, 'Ira'));
  await newWorkspace(page);
  await startRun(page, 'ok');
  await expect(page.getByText('Finished').first()).toBeVisible();
  const end = Date.UTC(2026, 0, 1, 13) / 1000;
  const at = (minute: number) => new Date((end - 3_600 + minute * 60) * 1000).toISOString();
  const evidence = (
    id: string,
    minute: number | null,
    more: Partial<IncidentEvidence>,
  ): IncidentEvidence => ({
    id,
    source: 'metrics',
    kind: 'metric',
    title: id,
    query: `sum(${id}{})`,
    state: 'up',
    at: minute === null ? null : at(minute),
    until: null,
    before: 0.05,
    during: 9.17,
    points: Array.from({ length: 60 }, (_, i) => {
      const time = i * 2 - 60;
      return [end - 3_600 + time * 60, minute !== null && time >= minute ? 9 + (i % 3) / 5 : 0.05];
    }),
    sample: null,
    ...more,
  });
  const line =
    "POST /checkout 500 TypeError: Cannot read properties of undefined (reading 'taxRate')";
  const report: IncidentReport = {
    description: 'Checkout shows an error page',
    window: { from: at(0), to: at(60), baselineFrom: at(-60), baselineTo: at(0) },
    outcome: 'likely_cause',
    summary: 'Checkout has failed since shortly after version 4.12.0 was released.',
    impact: 'About one in five requests failed.',
    earlier: [
      {
        executionId: '019b0000-0000-7000-8000-000000000002',
        at: '2026-05-01T08:00:00.000Z',
        description: 'Checkout failed in May',
        shared: ['http_requests_total (status=500) per second', 'Alert CheckoutErrors'],
        cause: 'The tax service was out of memory',
      },
    ],
    consulted: {
      executionId: '019b0000-0000-7000-8000-000000000003',
      agentId: 'devops',
      because: ['release'],
      checkedAt: '2026-06-01T10:05:00.000Z',
      summary: 'One workload runs out of memory.',
      problems: [
        {
          title: 'A container ran out of memory',
          resource: 'shop/checkout',
          level: 'degraded',
          facts: ['Restarted 7 times'],
          likelyCause: 'The new version needs more memory',
        },
      ],
      failure: null,
    },
    causes: [
      {
        statement: 'Version 4.12.0 breaks the tax calculation in checkout',
        strength: 'strong',
        doubts: [],
        supports: ['release', 'line'],
        contradicts: [],
        recommendation: 'Go back to version 4.11.0, then find out why the tax rate is missing.',
      },
      {
        statement: 'The server is overloaded',
        strength: 'weak',
        doubts: ['Nothing that changed supports it, apart from the symptom.'],
        supports: ['errors'],
        contradicts: ['cpu'],
        recommendation: 'Look at the load again if going back does not help.',
      },
    ],
    evidence: [
      evidence('errors', 20, {
        title: 'http_requests_total (status=500) per second',
        repeat: { query: {}, labels: {} },
      }),
      evidence('release', 18, {
        kind: 'change',
        state: 'new',
        title: 'shop now runs version 4.12.0',
        points: [],
      }),
      evidence('line', 20, {
        source: 'logs',
        kind: 'log',
        state: 'new',
        title: line,
        sample: line,
        before: 0,
        during: 240,
        points: Array.from({ length: 40 }, (_, i) => [end - 2_400 + i * 60, 6]),
      }),
      evidence('cpu', null, { title: 'cpu', state: 'normal', before: 0.35, during: 0.35 }),
    ],
    timeline: [],
    unknowns: ['Traces were not looked at.'],
    followUps: ['Test checkout with a product that has no tax rate.'],
  };
  await showInstead(page, 'incident-response', report);
  await page.reload();
  await expect(page.getByText('There is a well supported cause.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Checkout failed in May' })).toBeVisible();
  await expect(page.getByText('Partly working: A container ran out of memory')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the run of DevOps' })).toBeVisible();
  // Numbered by time, so the release comes before the errors it caused.
  await page.getByRole('link', { name: 'Evidence 1' }).click();
  await expect(page.locator('#evidence-release')).toBeInViewport();
  await expect(page.getByRole('img', { name: /Rose from 0.05 to 9.17/ })).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download postmortem draft' }).click();
  expect((await downloading).suggestedFilename()).toBe('postmortem.md');
  await inspect(page, 'incident');

  // The run behind this page is not a real investigation, so the check stops and says why.
  await page.getByRole('button', { name: 'Check whether it is over' }).click();
  await expect(page.getByText('There is no finished Incident Response run').first()).toBeVisible();
  await page.goBack();
  const signal = { was: 'rose from 0.05 to 9.17', text: 'Around 0.05 now.' };
  const check: IncidentReport = {
    ...report,
    outcome: 'not_recovered',
    summary: '1 of 2 changes from the earlier report are still there.',
    causes: [],
    evidence: [],
    unknowns: [],
    followUps: [],
    check: {
      of: '019b0000-0000-7000-8000-000000000001',
      signals: [
        { ...signal, title: 'http_requests_total', verdict: 'back' },
        { ...signal, title: 'queue_length', verdict: 'still', text: 'Around 9 now.' },
      ],
    },
  };
  await showInstead(page, 'incident-response', check);
  await page.reload();
  await expect(page.getByText('It is not over yet.')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Not back' })).toContainText(
    'queue_length',
  );
  await expect(page.getByRole('link', { name: 'The earlier report' })).toBeVisible();
  await inspect(page, 'incident-check');
});

test('a security report keeps severity apart from evidence and quotes hostile text', async ({
  page,
}) => {
  await signIn(page, await signUp(page, 'Sam'));
  await newWorkspace(page);
  await startRun(page, 'ok');
  await expect(page.getByText('Finished').first()).toBeVisible();
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute)).toISOString();
  const hostile = 'Failed password for <img src=x onerror=alert(1)> from 45.155.205.33 port 22';
  const report: SecurityReport = {
    description: 'Routine check',
    window: { from: at(-600), to: at(600), baselineFrom: at(-2000) },
    summary: 'The account deploy was probably taken over.',
    sources: [
      {
        name: 'Sign-in and access logs (Loki)',
        state: 'partly_read',
        events: 1204,
        note: 'There were more than could be read.',
      },
      { name: 'Audit log of this workspace', state: 'read', events: 0, note: '' },
    ],
    incidents: [
      {
        id: 'i1',
        title: 'Sign-in after many failures',
        severity: 'critical',
        score: 95,
        factors: [
          { reason: 'Sign-in after many failures', points: 65 },
          { reason: 'Together with: first administrator commands', points: 10 },
          { reason: 'Someone got in from the public internet', points: 10 },
        ],
        evidence: 'strong',
        identities: ['deploy'],
        addresses: ['45.155.205.33'],
        resources: ['root'],
        findings: ['f1', 'f2'],
        explanation: 'Someone guessed the password of deploy and then became root.',
        harmlessExplanation: 'A colleague signed in from home. Ask them.',
        containment: ['End the sessions of deploy.', 'Block 45.155.205.33.'],
        recovery: ['Give deploy a new key.'],
        earlier: [
          {
            executionId: '019b0000-0000-7000-8000-000000000001',
            at: at(-9000),
            title: 'Many refused requests',
            shared: ['45.155.205.33'],
          },
        ],
      },
    ],
    findings: [
      {
        id: 'f1',
        kind: 'sign_in_after_failures',
        text: 'A sign-in succeeded from an address that had failed 40 times before',
        from: at(0),
        to: at(6),
        count: 41,
        identities: ['deploy'],
        addresses: ['45.155.205.33'],
        resources: [],
        events: [{ at: at(0), source: 'logs', text: hostile }],
      },
      {
        id: 'f2',
        kind: 'first_admin_command',
        text: 'Administrator commands (1) by an identity that ran none in the earlier period',
        from: at(12),
        to: at(12),
        count: 1,
        identities: ['deploy'],
        addresses: [],
        resources: ['root'],
        events: [{ at: at(12), source: 'logs', text: 'sudo: deploy : COMMAND=/bin/sh' }],
      },
    ],
    unknowns: ['Cloud audit logs were not looked at.'],
    followUps: ['Turn off passwords for SSH.'],
  };
  await showInstead(page, 'security-analyst', report);
  await page.reload();
  await expect(page.getByText('Many refused requests (45.155.205.33)')).toBeVisible();
  await expect(page.getByText('Critical severity')).toBeVisible();
  await expect(page.getByText('Several kinds of evidence point the same way.')).toBeVisible();
  await page.getByText('Evidence (1 of 41)').click();
  await expect(page.getByRole('region', { name: 'Evidence of finding 1' })).toContainText(hostile);
  await inspect(page, 'security');
});

test('a DevOps report shows problems with their evidence, and a dangerous plan', async ({
  page,
}) => {
  await signIn(page, await signUp(page, 'Dee'));
  await newWorkspace(page);
  await startRun(page, 'ok');
  await expect(page.getByText('Finished').first()).toBeVisible();
  const hostile = '<img src=x onerror=alert(1)> DATABASE_URL is not set';
  const report: DevopsReport = {
    request: 'Our last deployment failed. Why?',
    summary: 'The new version of api stops at once because a setting is missing.',
    cluster: {
      namespace: 'shop',
      checkedAt: '2026-01-01T12:00:00.000Z',
      workloads: 4,
      pods: 9,
      problems: [
        {
          id: 'p1',
          kind: 'crashing',
          level: 'degraded',
          title: 'A container keeps stopping',
          resource: 'Deployment shop/api',
          facts: [
            'Container api: stopped with exit code 1, started again 6 times',
            '2 other pods of it still serve',
          ],
          log: { container: 'api-7f96b575b8-ksk4z/api', lines: ['starting', hostile] },
          likelyCause: 'The program needs DATABASE_URL, and the new version does not set it.',
          fix: ['Go back: kubectl rollout undo deployment/api -n shop', 'Add the setting.'],
          confirm: 'Compare the environment of the old and the new ReplicaSet.',
        },
        {
          id: 'p2',
          kind: 'no_memory_limit',
          level: 'advice',
          title: 'Containers have no memory limit',
          resource: '1 workload',
          facts: ['One of them can use up the memory of its node', 'Deployment shop/worker'],
          log: null,
          likelyCause: '',
          fix: [],
          confirm: '',
        },
      ],
    },
    since: {
      executionId: '019b0000-0000-7000-8000-000000000001',
      checkedAt: '2026-01-01T11:00:00.000Z',
      gone: [
        { kind: 'image_unavailable', title: 'An image cannot be fetched', resource: 'Pod shop/a' },
      ],
      still: [
        { kind: 'crashing', title: 'A container keeps stopping', resource: 'Deployment shop/api' },
      ],
      added: [],
      isCertain: false,
    },
    plan: {
      counts: { create: 1, update: 1, delete: 0, replace: 1, forget: 0 },
      changes: [
        {
          address: 'module.data.aws_db_instance.main',
          action: 'replace',
          level: 'critical',
          risks: [
            'It is deleted and created again, because of engine.',
            'It holds data or keys, which may be lost with it.',
          ],
          changed: [],
        },
        {
          address: 'aws_instance.web',
          action: 'update',
          level: 'ordinary',
          risks: [],
          changed: ['tags'],
        },
        {
          address: 'aws_instance.new',
          action: 'create',
          level: 'ordinary',
          risks: [],
          changed: [],
        },
      ],
      left: 0,
      drift: [{ address: 'aws_s3_bucket.logs', changed: ['tags'] }],
      advice: ['Take a snapshot of the database first.'],
    },
    rollout: {
      kind: 'rollback',
      resource: 'Deployment shop/api',
      from: 5,
      to: 4,
      changes: [{ container: 'api', before: 'shop/api:1.5', after: 'shop/api:1.4' }],
      differs: ['env of container api'],
      checks: [
        { state: 'warning', text: 'Helm manages this deployment.' },
        { state: 'unknown', text: 'The cluster does not keep whether revision 4 worked.' },
      ],
      steps: [
        {
          text: 'Carry it out.',
          command: 'kubectl rollout undo deployment/api -n shop --to-revision=4',
        },
      ],
      undo: [
        {
          text: 'If it goes wrong, return to what runs now.',
          command: 'kubectl rollout undo deployment/api -n shop --to-revision=5',
        },
      ],
    },
    unknowns: ['Pipelines were not looked at.'],
    followUps: ['Check settings before a rollout.'],
  };
  await showInstead(page, 'devops', report);
  await page.reload();
  await expect(page.getByText('An image cannot be fetched: Pod shop/a')).toBeVisible();
  await expect(page.getByText('may only be hidden')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check which are gone' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'A container keeps stopping' })).toBeVisible();
  await expect(page.getByText('1 of 3 planned changes is critical.')).toBeVisible();
  await page.getByText('Last log lines').click();
  await expect(page.getByRole('region', { name: /Log of api/ })).toContainText(hostile);
  const rollback = page.getByRole('region', { name: 'Plan for going back' });
  await expect(rollback).toContainText('now at revision 5, back to revision 4. Nothing was');
  await expect(rollback).toContainText('Look at this: Helm manages');
  await expect(rollback.getByText('--to-revision=5')).toBeVisible();
  await inspect(page, 'devops');
});

test('a restart report says what was checked and what became of the problems', async ({ page }) => {
  await signIn(page, await signUp(page, 'Rosa'));
  await newWorkspace(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Connect Kubernetes restarts' }).click();
  await expect(page.getByText(/may only get and patch deployments/)).toBeVisible();
  await inspect(page, 'connect-restarts');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Connect GitHub' }).click();
  await expect(page.getByLabel('Address')).toHaveCount(0);
  await inspect(page, 'connect-github');
  await page.getByLabel('App ID').fill('42');
  await page.getByLabel('Installation ID').fill('7');
  await page
    .getByLabel('Private key')
    .fill('-----BEGIN RSA PRIVATE KEY-----\nbm90IGEga2V5\n-----END RSA PRIVATE KEY-----');
  await page.getByRole('button', { name: 'Save GitHub' }).click();
  // Not a real key, so it is refused before GitHub is asked.
  await expect(
    page.getByText(/private key of the GitHub App cannot be read/).first(),
  ).toBeVisible();
  await startRun(page, 'ok');
  await expect(page.getByText('Finished').first()).toBeVisible();
  const report: DevopsReport = {
    request: 'Restart deployment/shop/web',
    summary: 'Deployment shop/web was restarted.',
    cluster: {
      namespace: 'shop',
      checkedAt: '2026-06-01T10:05:00.000Z',
      workloads: 2,
      pods: 3,
      problems: [],
    },
    plan: null,
    restart: {
      resource: 'Deployment shop/web',
      outcome: 'finished',
      text: 'All 2 pods are new and working.',
      at: '2026-06-01T10:04:00.000Z',
      checks: [
        { state: 'warning', text: 'Not all of its pods are up to date and working at the moment.' },
        {
          state: 'unknown',
          text: 'What the pods keep only in memory or on their own disk is lost.',
        },
      ],
      problems: {
        gone: [
          {
            kind: 'crashing',
            title: 'A container keeps stopping',
            resource: 'Deployment shop/web',
          },
        ],
        still: [],
        added: [],
        isCertain: true,
      },
    },
    unknowns: [],
    followUps: [],
  };
  await showInstead(page, 'devops', report);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Restart of Deployment shop/web' })).toBeVisible();
  await expect(page.getByText('All 2 pods are new and working.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No longer found' })).toBeVisible();
  await inspect(page, 'restart');
});

test('an admin turns an agent off, and sets a model for every run', async ({ page }) => {
  await signIn(page, await signUp(page, 'Vera'));
  await newWorkspace(page);
  await page.getByRole('link', { name: 'Agents' }).click();
  await page.getByRole('link', { name: 'DevOps' }).click();
  const settings = page.getByRole('form', { name: 'Settings of DevOps' });
  await settings.getByLabel('Model for every run').fill('openrouter/some/model');
  await settings.getByLabel('Most dollars for one run').fill('0.5');
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await expect(settings.getByText(/^Version 1, saved/)).toBeVisible();
  await expect(page.getByText('It uses openrouter/some/model')).toBeVisible();
  await expect(page.getByLabel('Model', { exact: true })).toHaveCount(0);
  await inspect(page, 'agent-settings');

  await settings.getByLabel('Turned on').uncheck();
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('DevOps is turned off in this workspace.')).toBeVisible();
  await page.reload();
  await expect(settings.getByLabel('Most dollars for one run')).toHaveValue('0.5');
  await expect(settings.getByLabel('Turned on')).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Start run' })).toHaveCount(0);
});

test('an admin chooses what an agent may do, and sees the effect', async ({ page }) => {
  await signIn(page, await signUp(page, 'Mona'));
  await newWorkspace(page);
  await page.getByRole('link', { name: 'Agents' }).click();
  await page.getByRole('link', { name: 'Diagnostic' }).click();
  await expect(page.getByText('Asks for approval every time')).toBeVisible();
  const settings = page.getByRole('form', { name: 'Settings of Diagnostic' });
  await settings.getByLabel('What it may do').selectOption('ADVISORY');
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Turned off by the mode of this agent')).toBeVisible();
  await expect(page.getByText('Asks for approval every time')).toHaveCount(0);
  await page.reload();
  await expect(settings.getByLabel('What it may do')).toHaveValue('ADVISORY');
});

test('an owner ends their own sessions through the Security Analyst and signs in again', async ({
  page,
}) => {
  const email = await signUp(page, 'Una');
  await signIn(page, email);
  await newWorkspace(page);
  await page.getByRole('link', { name: 'Agents' }).click();
  await page.getByRole('link', { name: 'Security Analyst' }).click();
  const settings = page.getByRole('form', { name: 'Settings of Security Analyst' });
  await settings.getByLabel('What it may do').selectOption('CONTROLLED');
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Asks for approval every time')).toBeVisible();
  await page.getByLabel('Member whose sessions to end').fill(email);
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByRole('heading', { name: `Run sessions.end on ${email}?` })).toBeVisible();
  await inspect(page, 'end-sessions-approval');
  await page.getByRole('button', { name: 'Approve once' }).click();
  // Their own session is one of those that ended.
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await signIn(page, email);
  await expect(page.getByText('Ended, and checked')).toBeVisible();
  await expect(page.getByText(/The session from before no longer gets into/)).toBeVisible();
  await inspect(page, 'end-sessions');
});

test('the overview, usage, agent and audit screens show what really happened', async ({ page }) => {
  await signIn(page, await signUp(page, 'Uma'));
  await newWorkspace(page);
  await startRun(page, 'ok');
  await expect(page.getByText('Finished').first()).toBeVisible();
  await page.getByRole('radio', { name: 'Not helpful' }).check();
  await page.getByLabel('Accuracy').selectOption('2');
  await page.getByLabel('Something is missing').check();
  await page.getByLabel('Comment').fill('The second note is not there.');
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await expect(page.getByText('Feedback saved.')).toBeVisible();
  await inspect(page, 'report-feedback');
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Not helpful' })).toBeChecked();
  await expect(page.getByLabel('Accuracy')).toHaveValue('2');
  await page.getByRole('link', { name: 'Feedback', exact: true }).click();
  await expect(
    page.getByRole('row', {
      name: /^Diagnostic 1 1 1 0 of 1 2 of 5 Not rated Something is missing/,
    }),
  ).toBeVisible();
  await expect(page.getByText('The second note is not there.')).toBeVisible();
  await inspect(page, 'feedback');
  await startRun(page, 'loop');
  await expect(page.getByText('Reached the limit of 12 steps').first()).toBeVisible();
  await startRun(page, 'approval');
  await expect(page.getByText('Waiting for approval')).toBeVisible();

  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(page.getByText('1 request waits for a decision.')).toBeVisible();
  await expect(page.getByRole('row', { name: /^Diagnostic 3 1 / })).toBeVisible();
  await expect(page.getByText('$0.00 of $')).toBeVisible();
  await page.getByText('Show as a table').click();
  await expect(page.getByRole('cell', { name: '3 runs, 1 failed' })).toBeVisible();
  await inspect(page, 'overview');

  await page.getByRole('link', { name: 'Runs', exact: true }).click();
  await page.getByLabel('Show status').selectOption('Finished');
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.reload();
  await expect(page.getByLabel('Show status')).toHaveValue('COMPLETED');
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.getByLabel('Show runs of').selectOption('DevOps');
  await expect(page.getByText('No run matches.')).toBeVisible();

  await page.getByRole('link', { name: 'Usage' }).click();
  await expect(page.getByRole('row', { name: /^Diagnostic 3 1 1 0 / })).toBeVisible();
  await expect(page.getByText('No model was asked in this period.')).toBeVisible();
  await inspect(page, 'usage');

  await page.getByRole('link', { name: 'Performance' }).click();
  await expect(page.getByRole('row', { name: /^Diagnostic 1 1 0 / })).toBeVisible();
  await expect(page.getByRole('row', { name: /^STEP_LIMIT Diagnostic 1 / })).toBeVisible();
  await expect(page.getByRole('row', { name: /^diagnostic\./ }).first()).toBeVisible();
  await expect(page.getByRole('row', { name: /^Diagnostic .* None waits 0$/ })).toBeVisible();
  await page.getByLabel('Agent', { exact: true }).selectOption('Diagnostic');
  await expect(page.getByRole('row', { name: /^STEP_LIMIT Diagnostic 1 / })).toBeVisible();
  await inspect(page, 'performance');

  await page.getByRole('link', { name: 'Test results' }).click();
  await expect(page.getByRole('heading', { name: 'Deep Research' })).toBeVisible();
  await expect(page.getByRole('row', { name: /^sources contradict each other/i })).toBeVisible();
  await inspect(page, 'evaluations');

  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('row', { name: /Uma Started a run/ })).toHaveCount(3);
  await expect(page.getByRole('row', { name: /Uma Created the workspace/ })).toBeVisible();
  const check = page.getByRole('button', { name: 'Check the log' });
  const printed = page.getByText(/^\d+-[0-9a-f]{64}$/);
  await expect(async () => {
    await check.click();
    await expect(printed).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await expect(page.getByText(/^All seals fit/)).toBeVisible();
  await expect(page.getByText(/^No copy exists outside this platform/)).toBeVisible();
  const noted = page.getByLabel('Fingerprint you noted earlier (optional)');
  await noted.fill((await printed.textContent())!);
  await check.click();
  await expect(page.getByText('The fingerprint you noted still fits.')).toBeVisible();
  await noted.fill(`1-${'0'.repeat(64)}`);
  await check.click();
  await expect(page.getByText(/^The fingerprint you noted does not belong/)).toBeVisible();
  await inspect(page, 'audit');

  await page.getByRole('link', { name: 'Settings' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download everything' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^workspace-.+\.jsonl$/);
  const lines = (await readFile(await download.path(), 'utf8')).trimEnd().split('\n');
  expect(lines[0]).toContain('"type":"workspace"');
  expect(lines.at(-1)).toContain('"type":"end"');
  await inspect(page, 'settings with export');

  await page.getByRole('link', { name: 'Agents', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Agents' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'DevOps' })).toBeVisible();
  await inspect(page, 'agents');
  await page.getByRole('link', { name: 'DevOps' }).click();
  await expect(page.getByText('It has not run here yet.')).toBeVisible();
  await expect(
    page.getByText('Any other change to the cluster, and applying a plan'),
  ).toBeVisible();
  await expect(page.getByText(/^This version was (not )?tested/)).toBeVisible();
  await inspect(page, 'agent');
  await page.getByRole('link', { name: 'Agents', exact: true }).click();
  await page.getByRole('link', { name: 'Diagnostic' }).click();
  await page.getByLabel('What to check').selectOption('ok');
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByRole('heading', { name: 'What happened' })).toBeVisible();
});

test('every section can be reached with the keyboard alone', async ({ page }) => {
  await signIn(page, await signUp(page, 'Kay'));
  await newWorkspace(page);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  const sections = [
    'Overview',
    'Agents',
    'Runs',
    'Approvals',
    'Usage',
    'Performance',
    'Feedback',
    'Test results',
    'Audit log',
    'Members',
  ];
  await page.getByLabel('Workspace', { exact: true }).first().focus();
  for (const name of sections) {
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();
});

test('a person protects their account with an app, signs in with it and signs a device out', async ({
  page,
  browser,
}) => {
  const email = await signUp(page, 'Tove');
  await signIn(page, email);
  await newWorkspace(page);
  const other = await browser.newContext();
  const elsewhere = await other.newPage();
  await elsewhere.goto('/sign-in');
  await signIn(elsewhere, email);
  await expect(elsewhere).not.toHaveURL(/sign-in/);

  await page.getByRole('link', { name: 'Your account' }).click();
  await expect(page.getByRole('heading', { name: 'Your account', exact: true })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(2);
  await inspect(page, 'account');
  await page.getByRole('button', { name: /^Sign out .*, signed in/ }).click();
  await expect(page.getByRole('status')).toContainText('is signed out');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await elsewhere.goto('/');
  await expect(elsewhere).toHaveURL(/sign-in/);

  await page.getByRole('button', { name: 'Turn on' }).click();
  await page.getByLabel('Your password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
  await inspect(page, 'account-qr');
  const key = await page.locator('code').innerText();
  const link = `otpauth://totp/x?secret=${key}`;
  await page.getByRole('textbox', { name: 'Code' }).fill(codeFor(link));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible();
  const recovery = await page.getByRole('listitem').first().innerText();
  await inspect(page, 'account-codes');
  await page.getByRole('button', { name: 'I have saved them' }).click();
  await expect(page.getByText('On. Signing in needs')).toBeVisible();

  await signIn(elsewhere, email);
  await expect(elsewhere.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await inspect(elsewhere, 'sign-in-code');
  await elsewhere.getByRole('textbox', { name: 'Code' }).fill('000000');
  await elsewhere.getByRole('button', { name: 'Continue' }).click();
  await expect(elsewhere.getByRole('main').getByRole('alert')).toBeVisible();
  await elsewhere.getByRole('button', { name: 'Use a recovery code instead' }).click();
  await elsewhere.getByLabel('Recovery code').fill(recovery);
  await elsewhere.getByRole('button', { name: 'Continue' }).click();
  await expect(elsewhere).toHaveURL(/\/w\//);
  await other.close();
});

test('an owner deletes a workspace, then their account', async ({ page }) => {
  const email = await signUp(page, 'Vera');
  await signIn(page, email);
  await newWorkspace(page, 'Short-lived');
  await page.getByRole('link', { name: 'Your account' }).click();
  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByLabel('Your password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByText('You own a workspace')).toBeVisible();

  await page.getByRole('link', { name: 'Back to your workspace' }).click();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Delete workspace' }).click();
  await page.getByLabel('Type the name').fill('Another');
  await page.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByText('That is not the name')).toBeVisible();
  await inspect(page, 'delete-workspace');
  await page.getByLabel('Type the name').fill('Short-lived');
  await page.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page).toHaveURL(/\/workspaces\/new/);

  await page.goto('/account');
  await page.getByRole('button', { name: 'Delete account' }).click();
  await inspect(page, 'delete-account');
  await page.getByLabel('Your password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page).toHaveURL(/sign-in/);
  await signIn(page, email);
  await expect(page.getByText('Invalid email or password')).toBeVisible();
});

test('a form sent before the page is ready keeps the password out of the address', async ({
  browser,
}) => {
  // Without scripts the browser sends the form itself, as it does while the page still loads.
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('early@example.com');
  await page.getByLabel('Password').fill('correct horse battery');
  const sent = page.waitForRequest((request) => request.isNavigationRequest());
  await page.getByRole('button', { name: 'Sign in' }).click();
  expect((await sent).method()).toBe('POST');
  expect(page.url()).not.toContain('password');
  await context.close();
});
