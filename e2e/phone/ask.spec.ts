import { expect, test } from '@playwright/test';
import { answerNow, deliver, resetMail } from '../support/mail';

test.beforeEach(async () => {
  await resetMail();
  await deliver({
    from: 'Hale Roofing <office@roofing.example>',
    subject: 'Your roof estimate with a long subject that needs to be cut short on a phone',
    labels: [],
    receivedAt: '2026-04-02T15:00:00Z',
    text: 'The quote for the new roof is $14,200, good for 60 days.',
  });
});

test('all four tabs and an answer fit a phone screen without sideways scrolling', async ({
  page,
}) => {
  await page.goto('/ask');
  const tabs = page.getByRole('navigation', { name: 'Main' }).getByRole('link');
  await expect(tabs).toHaveText(['Today', 'Inbox', 'Unsubscribe', 'Ask']);
  for (const tab of await tabs.all()) await expect(tab).toBeInViewport({ ratio: 1 });

  await page.getByLabel('Your question about your mail').fill('What was the roof quote?');
  await page.getByRole('button', { name: 'Ask' }).click();
  await expect(page.getByText('Waiting to start…')).toBeVisible();
  await answerNow();
  await expect(page.getByText('From your mail:')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
