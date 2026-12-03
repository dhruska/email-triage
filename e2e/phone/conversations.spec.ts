import { expect, test } from '@playwright/test';
import { resetMail } from '../support/mail';

test.beforeEach(async () => {
  await resetMail();
});

test('a conversation fits a phone screen without sideways scrolling', async ({ page }) => {
  await page.goto('/inbox');
  await page
    .getByTestId('message-row')
    .filter({ hasText: 'Hike Sunday?' })
    .getByRole('link')
    .click();
  await expect(page.getByRole('list', { name: 'Emails in this conversation' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
