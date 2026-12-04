import { expect, test } from '@playwright/test';
import { classifyNow, resetMail, setOllamaMode } from './support/mail';

test.beforeEach(async () => {
  await resetMail();
});

test('the local model sorts mail the rules couldn’t', async ({ page }) => {
  await page.goto('/inbox?c=unsorted');
  await expect(page.getByText('Staff PM role at Acme (remote)')).toBeVisible();
  await expect(page.getByRole('status')).toContainText(/Sorting with the local model: \d+ left/);

  await classifyNow();
  await page.goto('/inbox?c=recruiter');
  await expect(page.getByText('Staff PM role at Acme (remote)', { exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
});

test('says when the local model isn’t running', async ({ page }) => {
  await setOllamaMode('offline');
  await classifyNow();
  await page.goto('/inbox');
  await expect(page.getByRole('alert')).toContainText('The local model isn’t running');
  await expect(page.getByRole('alert')).toContainText('until the model is back');

  await setOllamaMode('ok');
  await classifyNow();
  await page.reload();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Settings shows the model in use, chosen on the Mac', async ({ page }) => {
  await classifyNow();
  await page.goto('/settings');
  const section = page.getByRole('region', { name: 'Local model' });
  await expect(section).toContainText('Model: qwen3.6:35b');
  await expect(section).toContainText('OLLAMA_MODEL');
  await expect(section.getByRole('status')).toContainText('Ready');
  await expect(page.getByLabel('Ollama model')).toHaveCount(0);
});
