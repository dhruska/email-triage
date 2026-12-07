import { expect, test, type Locator } from '@playwright/test';
import { gmailLabels, idOf, resetMail } from '../support/mail';

test.beforeEach(async () => {
  await resetMail();
});

/** Drags a row sideways with a finger. */
async function swipe(row: Locator, distance: number) {
  const box = (await row.boundingBox())!;
  const y = box.y + box.height / 2;
  const startX = box.x + box.width / 2;
  const touch = { pointerType: 'touch', pointerId: 1, isPrimary: true, clientY: y };
  await row.dispatchEvent('pointerdown', { ...touch, clientX: startX });
  for (let step = 1; step <= 5; step++) {
    await row.dispatchEvent('pointermove', { ...touch, clientX: startX + (distance * step) / 5 });
  }
  await row.dispatchEvent('pointerup', { ...touch, clientX: startX + distance });
}

test('swiping an email far enough archives it, and a short swipe doesn’t', async ({ page }) => {
  const id = await idOf('Your weekly digest');
  await page.goto('/inbox');
  const row = page.getByTestId('message-row').filter({ hasText: 'Your weekly digest' });

  await swipe(row, -60);
  await expect(row).toBeVisible();
  expect(await gmailLabels(id)).toContain('INBOX');

  await swipe(row, -250);
  await expect(page.getByText('Your weekly digest')).toHaveCount(0);
  await expect.poll(() => gmailLabels(id)).not.toContain('INBOX');
});

test('fits a phone screen without sideways scrolling', async ({ page }) => {
  await page.goto('/inbox');
  await expect(page.getByRole('region', { name: 'All mail' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the selection toolbar fits a phone screen, Archive included', async ({ page }) => {
  await page.goto('/inbox');
  await page.getByRole('checkbox', { name: 'Select “Your water bill is due December 5”' }).check();
  const archive = page
    .getByRole('toolbar', { name: 'Selected mail' })
    .getByRole('button', { name: 'Archive 1' });
  const box = (await archive.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});
