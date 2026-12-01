import { expect, test } from '@playwright/test';
import { answerFor, classifyNow, resetMail } from './support/mail';

test.beforeEach(async () => {
  await resetMail();
});

test('shows the model’s summary in the inbox', async ({ page }) => {
  await classifyNow();
  await page.goto('/inbox?c=recruiter');
  await expect(page.getByText('About: Staff PM role at Acme (remote)')).toBeVisible();
});

test('offers the model’s guess for Unsorted mail as one tap', async ({ page }) => {
  await answerFor('Quick question', 'needs_you', 0.55);
  await classifyNow();
  await page.goto('/inbox?c=unsorted');
  const row = page.getByRole('listitem').filter({ hasText: 'Quick question about the proposal' });
  await expect(row.getByText('Looks like Needs you (55% sure)')).toBeVisible();

  await row.getByRole('button', { name: 'Yes, Needs you' }).click();
  await expect(page.getByText('Moved to Needs you')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Learn from this' })).toHaveCount(0);
  await page.goto('/inbox?c=needs_you');
  await expect(page.getByText('Quick question about the proposal', { exact: true })).toBeVisible();
});

test('learns a sender rule from a move by hand, and can forget it', async ({ page }) => {
  await page.goto('/inbox?c=unsorted');
  await page.getByText('Following up: Staff PM at Acme').click();
  await page.getByLabel('Category').selectOption('recruiter');

  const prompt = page.getByRole('dialog', { name: 'Learn from this' });
  await prompt.getByRole('button', { name: /^Always for [^ ]+@/ }).click();
  await expect(page.getByText(/will go to Recruiter; moved 1 more/)).toBeVisible();

  await page.goto('/inbox?c=recruiter');
  await expect(page.getByText('Staff PM role at Acme (remote)')).toBeVisible();

  await page.getByRole('link', { name: 'Settings' }).click();
  const rules = page.getByRole('region', { name: 'Sender rules' });
  await expect(rules.getByText(/→ Recruiter/)).toBeVisible();
  await rules.getByRole('button', { name: /Remove the rule/ }).click();
  await expect(rules.getByText(/None yet/)).toBeVisible();
});

test('saves an email as an example for the model', async ({ page }) => {
  await page.goto('/inbox?c=unsorted');
  await page.getByText('Quick question about the proposal').click();
  await page.getByLabel('Category').selectOption('needs_you');
  await page
    .getByRole('dialog', { name: 'Learn from this' })
    .getByRole('button', { name: 'Learn from this email' })
    .click();
  await expect(page.getByText('The model will learn from this email.')).toBeVisible();

  await page.goto('/settings');
  const examples = page.getByRole('region', { name: 'Examples for the model' });
  await expect(examples.getByText('Quick question about the proposal')).toBeVisible();
  await expect(examples.getByText(/→ Needs you/)).toBeVisible();
});

test('changes settings, and explains a value it can’t use', async ({ page }) => {
  await page.goto('/settings');
  await page.getByLabel('Clear summaries after (months)').fill('6');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Clear summaries after (months)')).toHaveValue('6');

  await page.getByLabel('Ollama model').fill('not a model!');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('alert')).toContainText('Enter an Ollama model name');
});
