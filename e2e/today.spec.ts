import { expect, test } from '@playwright/test';
import {
  answerFor,
  classifyNow,
  deliver,
  gmailLabels,
  idOf,
  resetMail,
  syncNow,
} from './support/mail';

test.beforeEach(async () => {
  await resetMail();
  await answerFor('Claim now', 'spam', 0.95);
  await answerFor('Quick question', 'needs_you', 0.9);
  await classifyNow();
});

test('opens on Today, with alerts and their reasons', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Today');
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Today' }),
  ).toHaveAttribute('aria-current', 'page');

  const priority = page.getByRole('region', { name: 'Priority' });
  const alert = (subject: string) => priority.getByRole('listitem').filter({ hasText: subject });
  await expect(alert('New sign-in to your Acme account')).toContainText('Security alert');
  await expect(alert('Reset your password')).toContainText('Security alert');
  await expect(alert('Your water bill is due December 5')).toContainText(/Due (tomorrow|\w{3})/);
  await expect(alert('Dinner Saturday?')).toContainText('Priority');
  // A code you asked for isn't an alert.
  await expect(priority.getByText('Your verification code is 000000')).toHaveCount(0);
});

test('clearing an alert keeps the email in the inbox, with Undo', async ({ page }) => {
  const id = await idOf('Reset your password');
  await page.goto('/');
  const priority = page.getByRole('region', { name: 'Priority' });
  await priority.getByRole('button', { name: 'Clear the alert for “Reset your password”' }).click();
  await expect(priority.getByText('Reset your password', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Alert cleared. The email stays in your inbox.')).toBeVisible();
  expect(await gmailLabels(id)).toContain('INBOX');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(priority.getByText('Reset your password', { exact: true })).toBeVisible();

  // Cleared for good once Undo has passed: it stays off after a reload.
  await priority.getByRole('button', { name: 'Clear the alert for “Reset your password”' }).click();
  await expect(page.getByText('Alert cleared. The email stays in your inbox.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Priority' })).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'Priority' })
      .getByText('Reset your password', { exact: true }),
  ).toHaveCount(0);
  expect(await gmailLabels(id)).toContain('INBOX');
});

test('archiving from an alert clears it from the inbox, with Undo', async ({ page }) => {
  const id = await idOf('Reset your password');
  await page.goto('/');
  const priority = page.getByRole('region', { name: 'Priority' });
  await priority.getByRole('button', { name: 'Archive “Reset your password”' }).click();
  await expect(priority.getByText('Reset your password')).toHaveCount(0);
  await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => gmailLabels(id)).toContain('INBOX');
  await expect(priority.getByText('Reset your password', { exact: true })).toBeVisible();
});

test('archives the suggested batch except what was unticked, with Undo', async ({ page }) => {
  const keep = await idOf('Acme Weekly: the best of November');
  const clear = await idOf('Acme Weekly: 5 ideas for a cozy winter');
  await page.goto('/');
  const batch = page.getByRole('region', { name: 'Suggested to clear' });
  await expect(batch.getByLabel('Clear Newsletters & promos')).toBeChecked();
  await expect(batch.getByLabel('Clear Needs you')).toHaveCount(0);

  await batch.getByRole('button', { name: 'Show the emails in Newsletters & promos' }).click();
  await batch.getByLabel('Clear “Acme Weekly: the best of November”').uncheck();
  await expect(batch.getByText(/^\d+ of \d+$/)).toBeVisible();

  const button = batch.getByRole('button', { name: /^Archive all \d+$/ });
  const count = Number((await button.textContent())!.match(/\d+/)![0]);
  await button.click();
  await expect(page.getByText(`Archived ${count}`)).toBeVisible();
  await expect(batch.getByText('Acme Weekly: 5 ideas for a cozy winter')).toHaveCount(0);
  await expect(batch.getByLabel('Clear “Acme Weekly: the best of November”')).toBeChecked();
  await expect(batch.getByRole('button', { name: 'Archive all 1' })).toBeVisible();
  await expect.poll(() => gmailLabels(clear)).not.toContain('INBOX');
  expect(await gmailLabels(keep)).toContain('INBOX');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => gmailLabels(clear)).toContain('INBOX');
  await expect(batch.getByText('Acme Weekly: 5 ideas for a cozy winter')).toBeVisible();
});

test('suggests a conversation as one row, and archives all of it', async ({ page }) => {
  const hike = [await idOf('Hike Sunday?'), await idOf('Re: Hike Sunday?')];
  await page.goto('/inbox');
  await page.getByRole('checkbox', { name: 'Select “Hike Sunday?”' }).check();
  await page
    .getByRole('toolbar', { name: 'Selected mail' })
    .getByLabel('Move to')
    .selectOption({ label: 'FYI' });
  await expect(page.getByText('Moved to FYI')).toBeVisible();

  await page.goto('/');
  const batch = page.getByRole('region', { name: 'Suggested to clear' });
  await batch.getByRole('button', { name: 'Show the emails in FYI' }).click();
  await expect(batch.getByLabel(/^Clear “(Re: )?Hike Sunday\?”$/)).toHaveCount(1);
  await expect(batch.getByLabel('2 emails')).toBeVisible();

  // Untick everything else, then archive just the conversation.
  for (const group of await batch.getByLabel(/^Clear (?!FYI)/).all()) await group.uncheck();
  await batch.getByLabel('Clear FYI').uncheck();
  await batch.getByLabel('Clear “Hike Sunday?”').check();
  await batch.getByRole('button', { name: 'Archive all 1' }).click();
  await expect(page.getByText('Archived', { exact: true })).toBeVisible();
  for (const id of hike) await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');
});

test('keeps an email in the inbox and stops suggesting it, with Undo', async ({ page }) => {
  const id = await idOf('Acme Weekly: the best of November');
  await page.goto('/');
  const batch = page.getByRole('region', { name: 'Suggested to clear' });
  await batch.getByRole('button', { name: 'Show the emails in Newsletters & promos' }).click();
  await batch
    .getByRole('button', { name: 'Keep “Acme Weekly: the best of November” in the inbox' })
    .click();
  await expect(page.getByText('Kept in your inbox.', { exact: false })).toBeVisible();
  await expect(batch.getByText('Acme Weekly: the best of November')).toHaveCount(0);
  expect(await gmailLabels(id)).toContain('INBOX');

  await page.reload();
  await expect(batch.getByLabel('Clear Newsletters & promos')).toBeVisible();
  await batch.getByRole('button', { name: 'Show the emails in Newsletters & promos' }).click();
  await expect(batch.getByText('Acme Weekly: 5 ideas for a cozy winter')).toBeVisible();
  await expect(batch.getByText('Acme Weekly: the best of November')).toHaveCount(0);

  // Undo, from a fresh keep.
  await batch
    .getByRole('button', { name: 'Keep “Acme Weekly: 5 ideas for a cozy winter” in the inbox' })
    .click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(batch.getByText('Acme Weekly: 5 ideas for a cozy winter')).toBeVisible();
});

test('points at mail that looks like spam rather than archiving it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Review in the inbox' }).click();
  await expect(page).toHaveURL(/\/inbox\?c=spam$/);
  await expect(
    page.getByText('You have been selected!!! Claim now', { exact: true }),
  ).toBeVisible();
});

test('opening an email from Today goes back to Today', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('region', { name: 'Priority' })
    .getByRole('link', { name: /Dinner Saturday\?/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Dinner Saturday?' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('links to Needs you in the inbox instead of listing it', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Needs you' })).toHaveCount(0);
  const link = page.getByRole('link', { name: /^Needs you: \d+ in your inbox$/ });
  const count = Number((await link.textContent())!.match(/\d+/)![0]);
  await link.click();
  await expect(page).toHaveURL(/\/inbox\?c=needs_you$/);
  await expect(page.getByRole('button', { name: `Needs you ${count}` })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('shows new alerts once mail is sorted, without leaving the page', async ({ page }) => {
  await page.goto('/');
  const priority = page.getByRole('region', { name: 'Priority' });
  await expect(priority).toBeVisible();

  const tomorrow = new Date(Date.now() + 86_400_000);
  const due = [
    tomorrow.getFullYear(),
    String(tomorrow.getMonth() + 1).padStart(2, '0'),
    String(tomorrow.getDate()).padStart(2, '0'),
  ].join('-');
  await deliver({
    from: 'Power Co <billing@power.example.com>',
    subject: 'Your electric bill',
    text: `Amount due: $80.00, due by ${due}.`,
    receivedAt: new Date().toISOString(),
  });
  await syncNow();
  await classifyNow();
  // The page checks the sync status every 15 seconds when nothing is waiting; without the
  // refresh it would wait for its own once-a-minute check.
  await expect(
    priority.getByRole('listitem').filter({ hasText: 'Your electric bill' }),
  ).toContainText('Due tomorrow', { timeout: 25_000 });
  await expect(page).toHaveURL(/\/$/);
});

test('old inbox links still open the inbox', async ({ page }) => {
  await page.goto('/?c=bills');
  await expect(page).toHaveURL(/\/inbox\?c=bills$/);
});
