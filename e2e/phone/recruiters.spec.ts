import { expect, test } from '@playwright/test';
import { classifyNow, resetMail } from '../support/mail';

test('the recruiter log fits a phone screen, even while editing', async ({ page }) => {
  await resetMail();
  await classifyNow();
  await page.goto('/recruiters');
  await page.getByRole('button', { name: 'Edit the details of Acme · Staff PM' }).click();
  await expect(page.getByRole('button', { name: 'Save details' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
