import { expect, test, type Page } from '@playwright/test';
import { gmailLabels, idOf, oneClicks, resetMail } from './support/mail';

test.beforeEach(async () => {
  await resetMail();
});

const row = (page: Page, name: string) =>
  page.getByRole('region', { name: 'To review' }).getByRole('listitem', { name });

test('lists senders from the inbox, most unread first', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Unsubscribe' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Unsubscribe');
  await expect(row(page, 'Acme Weekly')).toContainText('2 emails');
  await expect(row(page, 'Acme Weekly')).toContainText('% unread');
  await expect(row(page, 'Neighborhood News')).toContainText('100% unread');
  // One email isn't enough to be listed.
  await expect(page.getByText('Trail Club')).toHaveCount(0);
});

test('one-click unsubscribes a verified sender and archives their mail, with Undo', async ({
  page,
}) => {
  const ids = [
    await idOf('Acme Weekly: 5 ideas for a cozy winter'),
    await idOf('Acme Weekly: the best of November'),
  ];
  await page.goto('/unsubscribe');
  await row(page, 'Acme Weekly').getByRole('button', { name: 'Unsubscribe' }).click();

  await expect(page.getByText('Unsubscribed from Acme Weekly and archived 2 emails')).toBeVisible();
  expect(await oneClicks()).toEqual(['https://acmeweekly.example.com/unsubscribe?u=made-up']);
  for (const id of ids) await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');
  await expect(row(page, 'Acme Weekly')).toHaveCount(0);

  await page
    .getByRole('region', { name: /Notifications/ })
    .getByRole('button', { name: 'Undo' })
    .click();
  for (const id of ids) await expect.poll(() => gmailLabels(id)).toContain('INBOX');
  await expect(row(page, 'Acme Weekly')).toBeVisible();
});

test('archives a sender’s mail without unsubscribing, with Undo', async ({ page }) => {
  const ids = [
    await idOf('Acme Weekly: 5 ideas for a cozy winter'),
    await idOf('Acme Weekly: the best of November'),
  ];
  await page.goto('/unsubscribe');
  await row(page, 'Acme Weekly')
    .getByRole('button', { name: 'Archive 2 emails from Acme Weekly' })
    .click();

  await expect(page.getByText('Archived 2 emails from Acme Weekly')).toBeVisible();
  for (const id of ids) await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');
  expect(await oneClicks()).toEqual([]);
  // With nothing left in the inbox, the sender leaves the queue until more arrives.
  await expect(row(page, 'Acme Weekly')).toHaveCount(0);

  await page
    .getByRole('region', { name: /Notifications/ })
    .getByRole('button', { name: 'Undo' })
    .click();
  for (const id of ids) await expect.poll(() => gmailLabels(id)).toContain('INBOX');
  await expect(
    row(page, 'Acme Weekly').getByRole('button', { name: 'Archive 2 emails from Acme Weekly' }),
  ).toBeVisible();
});

test('shows the link instead when the email can’t be verified', async ({ page }) => {
  await page.goto('/unsubscribe');
  const deals = row(page, 'Deals at Acme');
  await deals.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(deals).toContainText('couldn’t confirm this email came from the sender');
  const link = deals.getByRole('link', { name: 'Open the unsubscribe page' });
  await expect(link).toHaveAttribute('href', 'https://deals.example.com/unsubscribe?u=made-up');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(link).toHaveAttribute('target', '_blank');
  expect(await oneClicks()).toEqual([]);

  const id = await idOf('Flash sale: two days only');
  await deals.getByRole('button', { name: 'I’ve unsubscribed' }).click();
  await expect(
    page.getByText(/^Unsubscribed from Deals at Acme and archived \d+ emails?$/),
  ).toBeVisible();
  await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');
  await page.getByText('Already decided').click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Deals at Acme' })).toContainText(
    /^Deals at AcmeUnsubscribed on /,
  );
});

test('offers the address a DNS filter blocked, to copy', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  // The fake Gmail takes every one-click request, so the blocked answer is made up here.
  await page.route('**/api/unsubscribe', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          json: {
            status: 'manual',
            reason: 'The DNS filter blocked acmeweekly.example.com.',
            blockedHost: 'acmeweekly.example.com',
            link: 'https://acmeweekly.example.com/unsubscribe?u=made-up',
            mailto: null,
          },
        })
      : route.continue(),
  );
  await page.goto('/unsubscribe');
  const weekly = row(page, 'Acme Weekly');
  await weekly.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(weekly).toContainText('The DNS filter blocked acmeweekly.example.com.');
  await expect(weekly.getByRole('link', { name: 'Open the unsubscribe page' })).toBeVisible();
  await weekly.getByRole('button', { name: 'Copy the blocked address' }).click();
  await expect(page.getByText('Copied acmeweekly.example.com')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('acmeweekly.example.com');
});

test('offers the unsubscribe email for you to send', async ({ page }) => {
  await page.goto('/unsubscribe');
  const news = row(page, 'Neighborhood News');
  await news.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(news.getByRole('link', { name: 'Write the unsubscribe email' })).toHaveAttribute(
    'href',
    'mailto:leave@neighbors.example.com?subject=Unsubscribe',
  );
  await expect(news.getByRole('link', { name: 'Open the unsubscribe page' })).toHaveCount(0);
  await news.getByRole('button', { name: 'Cancel' }).click();
  await expect(news.getByRole('button', { name: 'Unsubscribe' })).toBeVisible();
});

test('keeps and snoozes senders, each undoable', async ({ page }) => {
  await page.goto('/unsubscribe');
  await row(page, 'Gadget Hub').getByRole('button', { name: 'Keep' }).click();
  await expect(page.getByText('Keeping Gadget Hub')).toBeVisible();
  await row(page, 'Neighborhood News').getByRole('button', { name: 'Snooze 30 days' }).click();
  await expect(page.getByText(/^Snoozed Neighborhood News until /)).toBeVisible();
  await expect(row(page, 'Gadget Hub')).toHaveCount(0);
  await expect(row(page, 'Neighborhood News')).toHaveCount(0);

  await page.getByText('Already decided').click();
  await page.getByRole('button', { name: 'Put Gadget Hub back in the queue' }).click();
  await expect(row(page, 'Gadget Hub')).toBeVisible();
});

test('after unsubscribing, new mail from the sender is suggested to clear', async ({ page }) => {
  await page.goto('/unsubscribe');
  await row(page, 'Neighborhood News').getByRole('button', { name: 'Unsubscribe' }).click();
  await page.getByRole('button', { name: 'I’ve unsubscribed' }).click();
  await expect(page.getByText(/^Unsubscribed from Neighborhood News/)).toBeVisible();
  const id = await idOf('Neighborhood News: fall cleanup day');
  await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');

  // Pretend one more arrives: put it back in the inbox, as a new delivery would.
  await page.request.post('/api/messages/unarchive', { data: { ids: [id] } });
  await page.goto('/');
  await expect(
    page
      .getByRole('region', { name: 'Suggested to clear' })
      .getByLabel('Clear From senders you unsubscribed from'),
  ).toBeChecked();
});
