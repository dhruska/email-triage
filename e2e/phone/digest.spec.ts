import { expect, test } from '@playwright/test';
import { classifyNow, resetMail } from '../support/mail';

test('the digest fits a phone screen without sideways scrolling', async ({ page }) => {
  await resetMail();
  await classifyNow();
  await page.goto('/');
  await page
    .getByRole('region', { name: 'Suggested to clear' })
    .getByRole('button', { name: 'Show the emails in Newsletters & promos' })
    .click();
  await expect(page.getByRole('region', { name: 'Priority' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
