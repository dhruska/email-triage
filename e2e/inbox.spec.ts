import { expect, test } from '@playwright/test';
import { deliver, gmailLabels, idOf, resetMail, syncNow } from './support/mail';

test.beforeEach(async () => {
  await resetMail();
});

test('groups the inbox by category, with counts, and filters it', async ({ page }) => {
  await page.goto('/inbox');
  const security = page.getByRole('region', { name: 'Security' });
  await expect(security.getByRole('heading')).toHaveText('Security 3');
  await expect(
    security.getByText('New sign-in to your Acme account', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Unsorted' }).getByText('Dinner Saturday?'),
  ).toBeVisible();

  await page.getByRole('button', { name: /^Newsletters & promos 10$/ }).click();
  await expect(page).toHaveURL(/\?c=newsletters$/);
  await expect(page.getByRole('main').getByRole('region')).toHaveCount(1);
  await expect(page.getByTestId('message-row')).toHaveCount(10);

  await page.getByRole('button', { name: /^All \d+$/ }).click();
  await expect(page.getByRole('region', { name: 'Security' })).toBeVisible();
});

test('archives one email in Gmail, and Undo puts it back', async ({ page }) => {
  const id = await idOf('Ends tonight: 30% off everything');
  await page.goto('/inbox');
  await page.getByTestId('message-row').filter({ hasText: 'Ends tonight' }).hover();
  await page.getByRole('button', { name: 'Archive “Ends tonight: 30% off everything”' }).click();

  await expect(page.getByText('Ends tonight: 30% off everything')).toHaveCount(0);
  await expect(page.getByText('Archived', { exact: true })).toBeVisible();
  await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Ends tonight: 30% off everything')).toBeVisible();
  await expect.poll(() => gmailLabels(id)).toContain('INBOX');
});

test('selects several emails, or a whole group, and archives them together', async ({ page }) => {
  await page.goto('/inbox');
  await page.getByRole('checkbox', { name: 'Select all in Security' }).check();
  await page.getByRole('checkbox', { name: 'Select “Dinner Saturday?”' }).check();
  const toolbar = page.getByRole('toolbar', { name: 'Selected mail' });
  await expect(toolbar).toContainText('4 selected');

  await toolbar.getByRole('button', { name: 'Archive 4' }).click();
  await expect(page.getByRole('region', { name: 'Security' })).toHaveCount(0);
  await expect(page.getByText('Dinner Saturday?')).toHaveCount(0);
  await expect(page.getByText('Archived 4')).toBeVisible();
  await expect(toolbar).toHaveCount(0);
  for (const subject of ['Reset your password', 'Dinner Saturday?']) {
    expect(await gmailLabels(await idOf(subject))).not.toContain('INBOX');
  }
});

test('moves mail to a category by hand', async ({ page }) => {
  await page.goto('/inbox');
  await page.getByRole('checkbox', { name: 'Select “Staff PM role at Acme (remote)”' }).check();
  await page.getByRole('combobox', { name: 'Move to' }).selectOption('Recruiter');
  await expect(page.getByText('Moved to Recruiter')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Recruiter' }).getByText('Staff PM role at Acme (remote)'),
  ).toBeVisible();
});

test('shows new mail after the next sync', async ({ page }) => {
  await page.goto('/inbox');
  await expect(page.getByText(/^Synced /)).toBeVisible();
  await deliver({
    from: 'Sam Rivera <sam.rivera@example.org>',
    subject: 'Just arrived',
    text: 'A new made-up email.',
    receivedAt: new Date().toISOString(),
  });
  await syncNow();
  await page.reload();
  await expect(
    page.getByRole('region', { name: 'Unsorted' }).getByText('Just arrived'),
  ).toBeVisible();
});
