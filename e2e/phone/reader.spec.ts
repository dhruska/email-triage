import { expect, test } from '@playwright/test';
import { idOf, resetMail } from '../support/mail';

test.use({
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});

test('the reader’s top bar fits an iPhone, Mail and Archive included', async ({ page }) => {
  await resetMail();
  await page.goto(`/m/${await idOf('Dinner Saturday?')}`);
  const archive = page.getByRole('button', { name: 'Archive' });
  await expect(page.getByRole('link', { name: /Mail/ })).toBeVisible();
  const box = (await archive.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});
