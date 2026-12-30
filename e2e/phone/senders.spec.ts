import { expect, test } from '@playwright/test';
import { resetMail } from '../support/mail';

test('the inbox by sender fits a phone screen, with a sender open and one selected', async ({
  page,
}) => {
  await resetMail();
  await page.goto('/inbox');
  await page.getByRole('button', { name: 'Group by sender' }).click();
  await page.getByRole('button', { name: 'Emails from Bright Bank', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: /^Archive “Autopay/ })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Select Bright Bank' }).check();
  await expect(page.getByRole('toolbar', { name: 'Selected senders' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
