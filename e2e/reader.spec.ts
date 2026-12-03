import { expect, test } from '@playwright/test';
import { gmailLabels, idOf, resetMail } from './support/mail';

const TRANSPARENT_GIF = Buffer.from('R0lGODlhAQABAAAAACH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

test.beforeEach(async () => {
  await resetMail();
});

test('opens an email live from Gmail and marks it read there', async ({ page }) => {
  const id = await idOf('Dinner Saturday?');
  expect(await gmailLabels(id)).toContain('UNREAD');

  await page.goto('/inbox');
  await page.getByRole('link', { name: /Dinner Saturday\?/ }).click();
  await expect(page.getByRole('heading', { name: 'Dinner Saturday?' })).toBeVisible();
  await expect(page.getByText('Are you free Saturday around 7?')).toBeVisible();
  await expect(page.getByText('No rule matched yet')).toBeVisible();
  await expect.poll(() => gmailLabels(id)).not.toContain('UNREAD');

  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/inbox$/);
  const row = page.getByTestId('message-row').filter({ hasText: 'Dinner Saturday?' });
  await expect(row.getByLabel('Unread')).toHaveCount(0);
});

test('blocks images from the internet until asked, so senders can’t tell it was opened', async ({
  page,
}) => {
  // Answers image requests here, so the test never touches the network, and records each one.
  const remote: string[] = [];
  await page.route(/^https?:\/\/(images|tracker)\.example\.com\//, (route) => {
    remote.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'image/gif', body: TRANSPARENT_GIF });
  });
  await page.goto(`/m/${await idOf('Acme Weekly: 5 ideas for a cozy winter')}`);

  const email = page.frameLocator('iframe[title^="Email"]');
  await expect(email.getByRole('heading', { name: 'Acme Weekly' })).toBeVisible();
  await expect(page.getByText(/Images from the internet are blocked/)).toBeVisible();
  await page.waitForTimeout(500);
  expect(remote).toEqual([]);

  // Dispatched rather than clicked: the click replaces the sandboxed frame, and Playwright's wait
  // for navigations after a real click sometimes never finishes then. The app itself is fine.
  await page.getByRole('button', { name: 'Load images' }).dispatchEvent('click');
  await expect.poll(() => remote.length).toBeGreaterThan(0);
});

test('never lets an email run scripts or reach the app', async ({ page }) => {
  await page.goto(`/m/${await idOf('Acme Weekly: 5 ideas for a cozy winter')}`);
  const frame = page.locator('iframe[title^="Email"]');
  await expect(frame).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  const srcdoc = (await frame.getAttribute('srcdoc')) ?? '';
  expect(srcdoc).toContain("default-src 'none'");
  expect(srcdoc).toContain('img-src data:;');
});

test('archives from the reader and goes back to the inbox', async ({ page }) => {
  const id = await idOf('Your weekly digest');
  await page.goto(`/m/${id}`);
  await expect(page.getByRole('heading', { name: 'Your weekly digest' })).toBeVisible();
  await page.getByRole('button', { name: 'Archive' }).click();
  await expect(page).toHaveURL(/\/inbox$/);
  await expect(page.getByText('Your weekly digest')).toHaveCount(0);
  await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');
});
