import { expect, test } from '@playwright/test';
import { resetMail } from '../support/mail';

test('the Unsubscribe page fits a phone screen without sideways scrolling', async ({ page }) => {
  await resetMail();
  await page.goto('/unsubscribe');
  const deals = page.getByRole('listitem', { name: 'Deals at Acme' });
  await deals.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(deals.getByRole('link', { name: 'Open the unsubscribe page' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
