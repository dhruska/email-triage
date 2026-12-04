import { expect, test, type Page } from '@playwright/test';
import { gmailLabels, idOf, resetMail } from './support/mail';

/*
 * The fake Gmail has a made-up conversation with Alex Kim: a question, your reply (sent, so not in
 * the inbox), and Alex's answer.
 */

test.beforeEach(async () => {
  await resetMail();
});

const hikeRow = (page: Page) => page.getByTestId('message-row').filter({ hasText: 'Hike Sunday?' });

test('shows a conversation as one row, with how many emails it has', async ({ page }) => {
  await page.goto('/inbox');
  await expect(hikeRow(page)).toHaveCount(1);
  await expect(hikeRow(page)).toContainText('Alex Kim');
  await expect(hikeRow(page).getByLabel('2 emails')).toBeVisible();
  // The newest email's words, and unread because the answer is.
  await expect(hikeRow(page)).toContainText('8am at the trailhead');
  await expect(hikeRow(page).getByLabel('Unread')).toBeVisible();
});

test('archives the whole conversation, and Undo puts it all back', async ({ page }) => {
  const ids = [await idOf('Hike Sunday?'), await idOf('Re: Hike Sunday?')];
  await page.goto('/inbox');
  await hikeRow(page).hover();
  await page.getByRole('button', { name: 'Archive “Hike Sunday?”' }).click();

  await expect(hikeRow(page)).toHaveCount(0);
  await expect(page.getByText('Archived', { exact: true })).toBeVisible();
  for (const id of ids) await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(hikeRow(page)).toHaveCount(1);
  for (const id of ids) await expect.poll(() => gmailLabels(id)).toContain('INBOX');
});

test('selecting a conversation selects all its emails', async ({ page }) => {
  const ids = [await idOf('Hike Sunday?'), await idOf('Re: Hike Sunday?')];
  await page.goto('/inbox');
  await page.getByRole('checkbox', { name: 'Select “Hike Sunday?”' }).check();
  const toolbar = page.getByRole('toolbar', { name: 'Selected mail' });
  await expect(toolbar).toContainText('1 selected');
  await toolbar.getByRole('button', { name: 'Archive 1' }).click();
  await expect(hikeRow(page)).toHaveCount(0);
  for (const id of ids) await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');
});

test('moving a conversation moves all of it', async ({ page }) => {
  await page.goto('/inbox');
  await page.getByRole('checkbox', { name: 'Select “Hike Sunday?”' }).check();
  await page
    .getByRole('toolbar', { name: 'Selected mail' })
    .getByLabel('Move to')
    .selectOption({ label: 'FYI' });
  const hike = page.getByTestId('message-row').filter({ hasText: 'Hike Sunday?' });
  await expect(hike).toHaveCount(1);
  await expect(hike).toContainText('FYI');
  await expect(hike.getByLabel('2 emails')).toBeVisible();
});

test('opens the whole conversation, with your reply, newest open', async ({ page }) => {
  const answer = await idOf('Re: Hike Sunday?');
  await page.goto('/inbox');
  await hikeRow(page).getByRole('link').click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hike Sunday?');
  const emails = page
    .getByRole('list', { name: 'Emails in this conversation' })
    .getByRole('listitem');
  await expect(emails).toHaveCount(3);
  await expect(emails.nth(0).getByRole('button')).toHaveAttribute('aria-expanded', 'false');
  await expect(emails.nth(0)).toContainText('Want to do the ridge trail');
  await expect(emails.nth(1)).toContainText('You');
  await expect(emails.nth(2).getByRole('button')).toHaveAttribute('aria-expanded', 'true');
  await expect(emails.nth(2)).toContainText('I’ll bring coffee');

  // A closed email opens when tapped.
  await emails.nth(1).getByRole('button').click();
  await expect(emails.nth(1).locator('pre')).toHaveText('I’m in. What time?');

  // Opening the conversation marked it read in Gmail.
  await expect.poll(() => gmailLabels(answer)).not.toContain('UNREAD');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(hikeRow(page).getByLabel('Unread')).toHaveCount(0);
});

test('archives the conversation from inside it', async ({ page }) => {
  const ids = [await idOf('Hike Sunday?'), await idOf('Re: Hike Sunday?')];
  await page.goto('/inbox');
  await hikeRow(page).getByRole('link').click();
  await expect(page.getByRole('list', { name: 'Emails in this conversation' })).toBeVisible();
  await page.getByRole('button', { name: 'Archive' }).click();
  await expect(hikeRow(page)).toHaveCount(0);
  for (const id of ids) await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');
});

test('shows what an inbox email was replying to, even when that was sent by you', async ({
  page,
}) => {
  await page.goto('/inbox');
  await page
    .getByTestId('message-row')
    .filter({ hasText: 'Re: photos from the trip' })
    .getByRole('link')
    .click();
  const emails = page
    .getByRole('list', { name: 'Emails in this conversation' })
    .getByRole('listitem');
  await expect(emails).toHaveCount(2);
  await expect(emails.nth(0)).toContainText('You');
  await expect(emails.nth(0)).toContainText('Here are the photos!');
  await expect(emails.nth(1)).toContainText('These came out great!');
});
