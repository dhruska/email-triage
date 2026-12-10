import { expect, test } from '@playwright/test';
import { answerNow, deliver, resetMail, setOllamaMode } from './support/mail';

test.beforeEach(async () => {
  await resetMail();
  // Archived months ago, so only Gmail search can find it.
  await deliver({
    from: 'Hale Roofing <office@roofing.example>',
    subject: 'Your roof estimate',
    labels: [],
    receivedAt: '2026-04-02T15:00:00Z',
    text: 'The quote for the new roof is $14,200, good for 60 days.',
  });
});

const question = (page: import('@playwright/test').Page, text: string) =>
  page.getByRole('list').getByRole('listitem', { name: text });

test('asks a question, shows progress, then the answer with the email it came from', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Ask' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ask');

  const box = page.getByLabel('Your question about your mail');
  await expect(page.getByRole('button', { name: 'Ask' })).toBeDisabled();
  await box.fill('What was the roof quote?');
  await box.press('Enter');
  await expect(box).toHaveValue('');
  const item = question(page, 'What was the roof quote?');
  await expect(item).toContainText('Waiting to start…');

  await answerNow();
  await expect(item).toContainText(
    'From your mail: The quote for the new roof is $14,200, good for 60 days.',
  );
  await expect(item).not.toContainText('Working…');
  const source = item.getByRole('list', { name: 'From these emails' }).getByRole('link');
  await expect(source).toHaveCount(1);
  await expect(source).toContainText('Hale Roofing · Your roof estimate');

  // The source opens in the reader, though it never reached the inbox.
  await source.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your roof estimate');
  await expect(page.getByText('Not in the inbox')).toBeVisible();
  await expect(page.getByText('The quote for the new roof is $14,200')).toBeVisible();

  // Back on Ask, the answer is still there.
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(question(page, 'What was the roof quote?')).toContainText('$14,200');
});

test('says plainly when the mail doesn’t have the answer', async ({ page }) => {
  await page.goto('/ask');
  await page.getByLabel('Your question about your mail').fill('When does my passport expire?');
  await page.getByRole('button', { name: 'Ask' }).click();
  await expect(page.getByText('Waiting to start…')).toBeVisible();
  await answerNow();
  const item = question(page, 'When does my passport expire?');
  await expect(item).toContainText('I couldn’t find that in your mail.');
  await expect(item.getByRole('list', { name: 'From these emails' })).toHaveCount(0);
});

test('explains a problem with the model, and can ask again', async ({ page }) => {
  await setOllamaMode('offline');
  await page.goto('/ask');
  await page.getByLabel('Your question about your mail').fill('What was the roof quote?');
  await page.getByRole('button', { name: 'Ask' }).click();
  await expect(page.getByText('Waiting to start…')).toBeVisible();
  await answerNow();
  const item = question(page, 'What was the roof quote?');
  await expect(item.getByRole('alert')).toContainText('The local model isn’t running');

  await setOllamaMode('ok');
  await item.getByRole('button', { name: 'Ask again' }).click();
  await expect(page.getByText('Waiting to start…')).toBeVisible();
  await answerNow();
  await expect(question(page, 'What was the roof quote?').first()).toContainText('$14,200');
});

test('removes a question, or all of them', async ({ page }) => {
  await page.goto('/ask');
  const box = page.getByLabel('Your question about your mail');
  for (const text of ['First question?', 'Second question?', 'Third question?']) {
    await box.fill(text);
    await box.press('Enter');
    await expect(question(page, text)).toBeVisible();
  }
  await question(page, 'Second question?').getByRole('button', { name: 'Remove question' }).click();
  await expect(question(page, 'Second question?')).toHaveCount(0);
  await expect(question(page, 'First question?')).toBeVisible();

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(page.getByRole('region', { name: 'Your questions' })).toHaveCount(0);
});

test('opens the answer a notification points to', async ({ page }) => {
  await page.goto('/ask');
  await page.getByLabel('Your question about your mail').fill('What was the roof quote?');
  await page.getByRole('button', { name: 'Ask' }).click();
  await expect(page.getByText('Waiting to start…')).toBeVisible();
  await answerNow();
  const id = await page.evaluate(async () => {
    const response = await fetch('/api/questions');
    return ((await response.json()) as { questions: Array<{ id: number }> }).questions[0]!.id;
  });
  await page.goto(`/ask?q=${id}`);
  await expect(question(page, 'What was the roof quote?')).toHaveClass(/bg-accent/);
});
