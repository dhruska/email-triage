import { expect, test } from '@playwright/test';
import { resetMail } from './support/mail';

test.beforeEach(async () => {
  await resetMail();
});

test('a VIP’s mail moves to Needs you and raises an alert, until removed', async ({ page }) => {
  await page.goto('/settings');
  const vips = page.getByRole('region', { name: 'VIP senders' });
  await vips.getByLabel('Add a VIP').fill('Riley@Talent.example.com');
  await vips.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByText('Added to VIP senders. 2 emails moved to Needs you.')).toBeVisible();
  await expect(vips.getByText('riley@talent.example.com')).toBeVisible();

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Digest' })
    .click();
  const alert = page
    .getByRole('region', { name: 'Priority' })
    .getByRole('listitem')
    .filter({ hasText: 'Staff PM role at Acme (remote)' });
  await expect(alert).toContainText('VIP');

  await page.goto('/settings');
  await vips
    .getByRole('button', { name: 'Remove riley@talent.example.com from VIP senders' })
    .click();
  await expect(vips.getByText('None yet.')).toBeVisible();
  await page.goto('/');
  await expect(page.getByText('Staff PM role at Acme (remote)')).toHaveCount(0);
});

test('adds a sender rule by hand', async ({ page }) => {
  await page.goto('/settings');
  const rules = page.getByRole('region', { name: 'Sender rules' });
  await rules.getByLabel('Add a rule').fill('@acmeweekly.example.com');
  await rules.getByLabel('Category for this sender').selectOption('fyi');
  await rules.getByRole('button', { name: 'Add rule' }).click();
  await expect(page.getByText(/^Rule added\. \d+ emails moved to FYI\.$/)).toBeVisible();
  await expect(rules.getByText('@acmeweekly.example.com → FYI')).toBeVisible();

  await page.goto('/inbox?c=fyi');
  await expect(
    page.getByText('Acme Weekly: 5 ideas for a cozy winter', { exact: true }),
  ).toBeVisible();
});

test('refuses a sender that isn’t an address or domain', async ({ page }) => {
  await page.goto('/settings');
  const vips = page.getByRole('region', { name: 'VIP senders' });
  await vips.getByLabel('Add a VIP').fill('riley');
  await vips.getByRole('button', { name: 'Add' }).click();
  await expect(
    page.getByText('Enter an email address, or a domain written as @example.com.'),
  ).toBeVisible();
  await expect(vips.getByLabel('Add a VIP')).toHaveValue('riley');
});

test('turning off an alert type takes it off the Priority strip', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Priority' })).toContainText('Security alert');

  await page.goto('/settings');
  await page
    .getByRole('region', { name: 'Priority alerts' })
    .getByRole('checkbox', { name: /^Security/ })
    .uncheck();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();

  await page.goto('/');
  await expect(page.getByText('Security alert')).toHaveCount(0);
});

test('changes the digest times, and refuses an evening before the morning', async ({ page }) => {
  await page.goto('/settings');
  await page.getByLabel('Evening digest').fill('06:00');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'The morning digest has to come before the evening one.',
  );

  // Midnight and one minute past: from then on, the evening digest is showing.
  await page.getByLabel('Morning digest').fill('00:00');
  await page.getByLabel('Evening digest').fill('00:01');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Evening digest');
  await expect(page.getByRole('region', { name: /^New since 12:00 am/ })).toBeVisible();
});
