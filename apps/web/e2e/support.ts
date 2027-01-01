import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';

const MAIL = 'http://localhost:8025/api/v1';
export const PASSWORD = `test-${randomUUID()}`;

/** Fails any test in which the page logs an error or breaks its own content policy. */
export const test = base.extend<{ quiet: undefined }>({
  quiet: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(String(error)));
      page.on('console', (message) => {
        // The browser itself logs refused requests; tests assert those where they matter.
        const expected = message.text().startsWith('Failed to load resource');
        if (message.type() === 'error' && !expected) problems.push(message.text());
      });
      await use(undefined);
      expect(problems).toEqual([]);
      // A page that still asks for something when its test ends must not fail it.
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    },
    { auto: true },
  ],
});

export async function linkFor(email: string, subject: string): Promise<string> {
  let link = '';
  await expect(async () => {
    const found = await fetch(`${MAIL}/search?query=${encodeURIComponent(`to:${email}`)}`);
    const { messages } = (await found.json()) as { messages: { ID: string; Subject: string }[] };
    const message = messages.find((m) => m.Subject.startsWith(subject));
    expect(message).toBeDefined();
    const { Text } = (await (await fetch(`${MAIL}/message/${message!.ID}`)).json()) as {
      Text: string;
    };
    link = /https?:\/\/\S+/.exec(Text)![0];
  }).toPass();
  return link;
}

/** Every screen passes automated accessibility checks in both themes, and is kept as a picture. */
export async function inspect(page: Page, name: string) {
  const { project } = test.info();
  mkdirSync('test-results/screens', { recursive: true });
  // Next.js can set the title a moment after the content.
  await expect(page).toHaveTitle(/\S/);
  // The page itself, not the outline that is shown before it.
  await expect(page.getByRole('status').filter({ hasText: /^Loading$/ })).toHaveCount(0);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`),
      `${name}, ${theme}`,
    ).toEqual([]);
    const path = `test-results/screens/${name}-${project.name}-${theme}.png`;
    await page.screenshot({ path, fullPage: true });
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
}

export async function signUp(page: Page, name: string) {
  const email = `${name.toLowerCase()}-${randomUUID()}@example.com`;
  await page.goto('/sign-up');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto(await linkFor(email, 'Verify'));
  await expect(page.getByText('Your email is verified')).toBeVisible();
  return email;
}

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function newWorkspace(page: Page, name = 'Acme') {
  await expect(page.getByRole('heading', { name: 'Create a workspace' })).toBeVisible();
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByText('Nothing has run here yet')).toBeVisible();
}

export async function startRun(page: Page, scenario: string, fields: Record<string, string> = {}) {
  await page.getByRole('link', { name: 'Runs', exact: true }).click();
  await page.getByRole('link', { name: 'Start a run' }).click();
  await page.getByLabel('Agent', { exact: true }).selectOption('Diagnostic');
  await page.getByLabel('What to check').selectOption(scenario);
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label).fill(value);
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByRole('heading', { name: 'What happened' })).toBeVisible();
}

/** No model key is available here, so a finished run is given another agent's result to show. */
export async function showInstead(page: Page, agentId: string, output: object) {
  await page.route(/\/executions\/[^/]+$/, async (route) => {
    const response = await route.fetch();
    const { data } = (await response.json()) as { data: object };
    await route.fulfill({ response, json: { data: { ...data, agentId, output } } });
  });
}
