import { expect, test } from '@playwright/test';
import { TEST_PASSWORD } from './global-setup';
import { resetMail } from './support/mail';

test.use({ storageState: { cookies: [], origins: [] } });

test.beforeEach(async () => {
  await resetMail();
});

test('requires signing in, and returns to the page asked for', async ({ page }) => {
  await page.goto('/inbox?c=security');
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel('Password').fill('not the password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('That password isn’t right.');

  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/inbox\?c=security$/);
  await expect(page.getByRole('region', { name: 'Security' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/inbox');
  await expect(page).toHaveURL(/\/login/);
});
