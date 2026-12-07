import { expect, test } from '@playwright/test';
import { idOf, resetMail } from './support/mail';

test.beforeEach(async () => {
  await resetMail();
});

test.describe('on an iPhone', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });

  test('offers to open the email in Apple Mail, by its Message-ID', async ({ page }) => {
    const id = await idOf('Dinner Saturday?');
    await page.goto(`/m/${id}`);
    await expect(page.getByRole('link', { name: /Mail/ })).toHaveAttribute(
      'href',
      `message://${encodeURIComponent(`<${id}@mail.example.com>`)}`,
    );
  });
});

test('doesn’t offer Apple Mail where it can’t open', async ({ page }) => {
  await page.goto(`/m/${await idOf('Dinner Saturday?')}`);
  await expect(page.getByRole('heading', { name: 'Dinner Saturday?' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Mail/ })).toHaveCount(0);
});
