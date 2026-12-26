import { expect } from '@playwright/test';
import { execSync } from 'node:child_process';
import { newWorkspace, signIn, signUp, startRun, test } from './support.ts';

test('the live view continues where it was after the API restarts', async ({ page }) => {
  const email = await signUp(page, 'Rui');
  await signIn(page, email);
  await newWorkspace(page);
  await startRun(page, 'ok', { Steps: '8', 'Pause in each step, ms': '1500' });
  const done = page.getByRole('button', { name: /diagnostic.echo.*took/ });
  await expect(done).toHaveCount(2);
  // COMPOSE_PROJECT_NAME picks the stack when it is not the default one.
  execSync('docker compose --profile app restart --timeout 1 api', { stdio: 'ignore' });
  await expect(done).toHaveCount(8, { timeout: 30_000 });
  await expect(page.getByText('Connection lost')).toBeHidden();
});
