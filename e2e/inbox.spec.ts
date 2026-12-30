import { expect, test, type Page } from '@playwright/test';
import { deliver, gmailLabels, idOf, resetMail, syncNow } from './support/mail';

test.beforeEach(async () => {
  await resetMail();
});

const row = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({ hasText: subject });

test('lists the inbox newest first, each row labeled with its category, and filters it', async ({
  page,
}) => {
  await page.goto('/inbox');
  const all = page.getByRole('region', { name: 'All mail' });
  await expect(all.getByRole('heading')).toHaveText(/^All mail \d+$/);
  await expect(page.getByRole('main').getByRole('region')).toHaveCount(1);
  await expect(row(page, 'New sign-in to your Acme account')).toContainText('Security');
  await expect(row(page, 'Dinner Saturday?')).toContainText('Unsorted');
  // By date, not by category: the newer Unsorted email comes before the older Security one.
  const subjects = await page.getByTestId('message-row').allInnerTexts();
  const at = (subject: string) => subjects.findIndex((text) => text.includes(subject));
  expect(at('Dinner Saturday?')).toBeLessThan(at('New sign-in to your Acme account'));

  await page.getByRole('button', { name: /^Newsletters & promos 10$/ }).click();
  await expect(page).toHaveURL(/\?c=newsletters$/);
  await expect(page.getByRole('main').getByRole('region')).toHaveCount(1);
  await expect(page.getByTestId('message-row')).toHaveCount(10);
  // One category: no labels needed.
  await expect(page.getByTestId('message-row').first()).not.toContainText('Newsletters & promos');

  await page.getByRole('button', { name: /^All \d+$/ }).click();
  await expect(page.getByRole('region', { name: 'All mail' })).toBeVisible();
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

test('selects several emails, or a whole category, and archives them together', async ({
  page,
}) => {
  await page.goto('/inbox');
  await page.getByRole('button', { name: /^Security \d+$/ }).click();
  await page.getByRole('checkbox', { name: 'Select all in Security' }).check();
  await page.getByRole('button', { name: /^All \d+$/ }).click();
  await page.getByRole('checkbox', { name: 'Select “Dinner Saturday?”' }).check();
  const toolbar = page.getByRole('toolbar', { name: 'Selected mail' });
  await expect(toolbar).toContainText('4 selected');

  await toolbar.getByRole('button', { name: 'Archive 4' }).click();
  await expect(page.getByRole('button', { name: /^Security \d+$/ })).toHaveCount(0);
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
  await expect(row(page, 'Staff PM role at Acme (remote)')).toContainText('Recruiter');
});

test('keeps mail in the inbox, lists it under Kept, and stops keeping it', async ({ page }) => {
  const id = await idOf('Your water bill is due December 5');
  await page.goto('/inbox');
  await page.getByRole('checkbox', { name: 'Select “Your water bill is due December 5”' }).check();
  const toolbar = page.getByRole('toolbar', { name: 'Selected mail' });
  await toolbar.getByRole('button', { name: 'Keep' }).click();
  await expect(row(page, 'Your water bill is due December 5')).toContainText('Kept');
  expect(await gmailLabels(id)).toContain('INBOX');

  await page.getByRole('button', { name: /^Kept 1$/ }).click();
  await expect(page).toHaveURL(/\?c=kept$/);
  await expect(page.getByTestId('message-row')).toHaveCount(1);

  await page.getByRole('checkbox', { name: 'Select “Your water bill is due December 5”' }).check();
  await toolbar.getByRole('button', { name: 'Stop keeping' }).click();
  await expect(page.getByText('No longer kept.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('message-row')).toHaveCount(0);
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
  await expect(page.getByTestId('message-row').first()).toContainText('Just arrived');
  await expect(row(page, 'Just arrived')).toContainText('Unsorted');
});

test.describe('grouped by sender', () => {
  const STATEMENT = 'Your November statement is ready';
  const AUTOPAY = 'Autopay scheduled for your card';
  const bank = (page: Page) => page.getByRole('listitem', { name: 'Bright Bank' });

  test('archives everything from one sender, with Undo, and remembers the view', async ({
    page,
  }) => {
    const ids = [await idOf(STATEMENT), await idOf(AUTOPAY)];
    await page.goto('/inbox');
    await page.getByRole('button', { name: 'Group by sender' }).click();
    await expect(page.getByTestId('message-row')).toHaveCount(0);
    await expect(bank(page)).toContainText('2 emails · 1 unread');

    await bank(page).getByRole('button', { name: 'Archive 2 emails from Bright Bank' }).click();
    await expect(page.getByText('Archived 2 emails from Bright Bank')).toBeVisible();
    await expect(bank(page)).toHaveCount(0);
    for (const id of ids) expect(await gmailLabels(id)).not.toContain('INBOX');

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(bank(page)).toContainText('2 emails');
    for (const id of ids) expect(await gmailLabels(id)).toContain('INBOX');

    await page.reload();
    await expect(bank(page)).toBeVisible();
    await page.getByRole('button', { name: 'Group by sender' }).click();
    await expect(row(page, STATEMENT)).toBeVisible();
  });

  test('leaves out kept emails and unticked ones, even after reading one', async ({ page }) => {
    await deliver({
      from: 'Bright Bank <alerts@brightbank.example.com>',
      subject: 'Your tax form is ready',
      text: 'A made-up tax form.',
      receivedAt: new Date().toISOString(),
    });
    await syncNow();
    const [tax, statement, autopay] = [
      await idOf('Your tax form is ready'),
      await idOf(STATEMENT),
      await idOf(AUTOPAY),
    ];
    await page.goto('/inbox');
    await page.request.post('/api/messages/keep', { data: { ids: [tax] } });
    await page.getByRole('button', { name: 'Group by sender' }).click();
    await expect(bank(page)).toContainText('3 emails · 2 unread · 1 kept');
    await expect(bank(page).getByRole('button', { name: /^Archive 2 emails/ })).toBeVisible();

    await bank(page).getByRole('button', { name: 'Emails from Bright Bank', exact: true }).click();
    const tick = (subject: string) =>
      bank(page).getByRole('checkbox', { name: `Archive “${subject}”` });
    await expect(tick('Your tax form is ready')).not.toBeChecked();
    await tick(STATEMENT).uncheck();
    await bank(page).getByRole('link', { name: AUTOPAY }).click();
    await expect(page.getByRole('heading', { name: AUTOPAY })).toBeVisible();
    await page.goBack();
    await expect(tick(STATEMENT)).not.toBeChecked();

    await bank(page).getByRole('button', { name: 'Archive 1 email from Bright Bank' }).click();
    await expect(page.getByText('Archived 1 email from Bright Bank')).toBeVisible();
    expect(await gmailLabels(autopay)).not.toContain('INBOX');
    for (const id of [tax, statement]) expect(await gmailLabels(id)).toContain('INBOX');
  });

  test('doesn’t archive mail that arrived after the list was shown', async ({ page }) => {
    await page.goto('/inbox');
    await page.getByRole('button', { name: 'Group by sender' }).click();
    await expect(bank(page)).toContainText('2 emails');
    await deliver({
      from: 'Bright Bank <alerts@brightbank.example.com>',
      subject: 'Unusual activity on your card',
      text: 'A made-up alert.',
      receivedAt: new Date().toISOString(),
    });
    await syncNow();
    await bank(page).getByRole('button', { name: 'Archive 2 emails from Bright Bank' }).click();
    await expect(bank(page)).toContainText('1 email');
    expect(await gmailLabels(await idOf('Unusual activity on your card'))).toContain('INBOX');
  });

  test('archives several senders, only within the chosen category', async ({ page }) => {
    await page.goto('/inbox');
    await page.getByRole('button', { name: 'Group by sender' }).click();
    await page.getByRole('button', { name: /^Newsletters & promos \d+$/ }).click();
    await expect(bank(page)).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'Select Acme Weekly' }).check();
    await page.getByRole('checkbox', { name: 'Select Gadget Hub' }).check();
    const toolbar = page.getByRole('toolbar', { name: 'Selected senders' });
    await expect(toolbar).toContainText('2 senders');
    await toolbar.getByRole('button', { name: /^Archive \d+ emails$/ }).click();
    await expect(page.getByText(/^Archived \d+ emails from 2 senders$/)).toBeVisible();
    await expect(toolbar).toHaveCount(0);
    await expect(page.getByRole('listitem', { name: 'Acme Weekly' })).toHaveCount(0);
    expect(await gmailLabels(await idOf(STATEMENT))).toContain('INBOX');
  });
});
