import { expect, test } from '@playwright/test';
import { resetMail } from '../support/mail';

test.use({
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});

test('on an iPhone, explains adding the app to the Home Screen first', async ({ page }) => {
  await resetMail();
  await page.goto('/settings');
  const section = page.getByRole('region', { name: 'Notifications', exact: true });
  await expect(section).toContainText('“Add to Home Screen,”');
  await expect(section.getByRole('button', { name: 'Notify this device' })).toHaveCount(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
