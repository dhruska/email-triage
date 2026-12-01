import { expect, test, type Page } from '@playwright/test';
import { classifyNow, resetMail } from './support/mail';

test.beforeEach(async () => {
  await resetMail();
  await classifyNow();
});

const row = (page: Page, name: string | RegExp) =>
  page.getByRole('main').getByRole('listitem', { name });

test('opens from the Inbox’s Recruiter category and from Settings, not a tab', async ({ page }) => {
  await page.goto('/inbox?c=recruiter');
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Recruiter/ }),
  ).toHaveCount(0);
  await page.getByRole('link', { name: 'recruiter log' }).click();
  await expect(page.getByRole('heading', { name: 'Recruiter log' })).toBeVisible();
  const acme = row(page, 'Acme · Staff PM');
  await expect(acme).toContainText('$180K–$220K a year');
  await expect(acme).toContainText('Remote');
  await expect(acme).toContainText('Staff PM role at Acme (remote)');

  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/inbox\?c=recruiter$/);

  await page.goto('/settings');
  await page.getByRole('link', { name: 'Open the recruiter log' }).click();
  await expect(page.getByRole('heading', { name: 'Recruiter log' })).toBeVisible();
});

test('criteria make matching outreach alert, and the log can show only matches', async ({
  page,
}) => {
  await page.goto('/recruiters');
  await expect(page.getByRole('button', { name: 'Matches your criteria' })).toHaveCount(0);
  await expect(page.getByText('To be alerted about roles that suit you')).toBeVisible();

  await page.goto('/settings');
  await page.getByLabel('Minimum pay per year').fill('200000');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();

  await page.goto('/');
  await expect(
    page
      .getByRole('region', { name: 'Priority' })
      .getByRole('listitem')
      .filter({ hasText: 'Staff PM role at Acme (remote)' }),
  ).toContainText('Recruiter match');

  await page.goto('/recruiters');
  await page.getByRole('button', { name: 'Matches your criteria' }).click();
  await expect(row(page, 'Acme · Staff PM')).toContainText('Recruiter match');
});

test('correcting the pay by hand changes the match', async ({ page }) => {
  await page.goto('/settings');
  await page.getByLabel('Minimum pay per year').fill('200000');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();

  await page.goto('/recruiters');
  const acme = row(page, 'Acme · Staff PM');
  await expect(acme).toContainText('Recruiter match');
  await acme.getByRole('button', { name: 'Edit the details of Acme · Staff PM' }).click();
  await acme.getByLabel('Pay from').fill('120000');
  await acme.getByLabel('to', { exact: true }).fill('150000');
  await acme.getByRole('button', { name: 'Save details' }).click();
  await expect(page.getByText('Details saved')).toBeVisible();
  await expect(acme).toContainText('$120K–$150K a year');
  await expect(acme).not.toContainText('Recruiter match');
});

test('mail moved to Recruiter by hand gets its details read', async ({ page }) => {
  await page.goto('/inbox');
  await page.getByRole('checkbox', { name: 'Select “Following up: Staff PM at Acme”' }).check();
  await page
    .getByRole('toolbar', { name: 'Selected mail' })
    .getByLabel('Move to')
    .selectOption('recruiter');
  await expect(page.getByText(/Moved to Recruiter|Learn from this/).first()).toBeVisible();

  await classifyNow();
  await page.goto('/recruiters');
  await expect(
    page
      .getByRole('main')
      .getByRole('listitem')
      .filter({ hasText: 'Following up: Staff PM at Acme' }),
  ).toContainText('Acme · Staff PM');
});

test('searches and filters', async ({ page }) => {
  await page.goto('/recruiters');
  await page.getByLabel('Search the recruiter log').fill('globex');
  await expect(page.getByText('Nothing matches these filters.')).toBeVisible();
  await page.getByLabel('Search the recruiter log').fill('acme');
  await expect(row(page, 'Acme · Staff PM')).toBeVisible();
  await page.getByRole('button', { name: 'Pay stated' }).click();
  await expect(row(page, 'Acme · Staff PM')).toBeVisible();
  await page.getByRole('button', { name: 'In inbox' }).click();
  await expect(page.getByRole('button', { name: 'In inbox' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
