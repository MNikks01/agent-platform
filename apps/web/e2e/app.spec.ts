import type { EngineeringReport, ResearchReport } from '@platform/contracts';
import { expect } from '@playwright/test';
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
  await expect(guest.getByRole('heading', { name: 'Runs' })).toBeVisible();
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
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Workspace name')).toHaveValue('Renamed');
  await expect(page.getByLabel('People may approve their own runs')).not.toBeChecked();
  await expect(page.getByLabel('Model budget per month, US dollars')).toHaveValue('25');
  await inspect(page, 'settings');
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
  await expect(page.getByRole('heading', { name: 'Runs' })).toBeVisible();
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
      { id: 's1', url: 'https://telmark.example/harrow', title: 'Telmark Roads', status: 'read' },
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
  await expect(page.getByRole('link', { name: 'Telmark Roads' }).first()).toHaveAttribute(
    'rel',
    /noreferrer/,
  );
  await expect(page.getByRole('link', { name: 'Hostile' })).toHaveCount(0);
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
    concerns: ['Negative totals are not handled.'],
  };
  await showInstead(page, 'software-engineering', report);
  await page.reload();
  await expect(page.getByText('The tests fail without the fix and pass with it.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Patch' })).toContainText('+  return Math.ceil');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download patch' }).click();
  expect((await downloading).suggestedFilename()).toBe('change.patch');
  await page.getByText('With the patch, in a fresh copy: passed').click();
  await expect(page.getByText('# pass 3')).toBeVisible();
  await inspect(page, 'engineering');
});
