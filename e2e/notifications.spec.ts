import { createECDH, randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { deliver, fakePushEndpoint, notifyNow, pushes, resetMail, syncNow } from './support/mail';

test.use({ permissions: ['notifications'] });

/**
 * Headless Chrome can't reach a real push service, so the browser's subscribe is replaced by one
 * that hands out the fake push service's address, with real keys so notifications can be
 * encrypted. Everything else, including the service worker, is the real thing.
 */
test.beforeEach(async ({ page }) => {
  await resetMail();
  const ecdh = createECDH('prime256v1');
  const keys = {
    p256dh: ecdh.generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
  await page.addInitScript(
    ({ endpoint, keys }) => {
      const made = () => ({
        endpoint,
        toJSON: () => ({ endpoint, keys }),
        unsubscribe: async () => {
          sessionStorage.removeItem('fake-push');
          return true;
        },
      });
      PushManager.prototype.subscribe = async function () {
        sessionStorage.setItem('fake-push', '1');
        return made() as unknown as PushSubscription;
      };
      PushManager.prototype.getSubscription = async function () {
        return (sessionStorage.getItem('fake-push') ? made() : null) as PushSubscription | null;
      };
    },
    { endpoint: fakePushEndpoint('this-device'), keys },
  );
});

test('turns notifications on, sends a test, and turns them off', async ({ page }) => {
  await page.goto('/settings');
  const section = page.getByRole('region', { name: 'Notifications', exact: true });
  await section.getByRole('button', { name: 'Notify this device' }).click();
  await expect(page.getByText('Notifications are on for this device')).toBeVisible();
  await expect(section.getByText('On for this device.')).toBeVisible();

  await section.getByRole('button', { name: 'Send a test' }).click();
  await expect(page.getByText('Test sent.')).toBeVisible();
  await expect.poll(async () => (await pushes()).length).toBe(1);
  expect((await pushes())[0]).toMatchObject({
    path: '/push/this-device',
    signed: true,
    encrypted: true,
  });
  // The service worker is the real one.
  expect(
    await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistration('/'))?.active?.scriptURL,
    ),
  ).toMatch(/\/sw\.js$/);

  await section.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('Notifications are off for this device')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Notify this device' })).toBeVisible();
});

test('a new Priority alert notifies, but alerts already showing don’t', async ({ page }) => {
  await page.request.post('/api/vip-senders', { data: { match: 'jordan.lee@example.com' } });
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Notify this device' }).click();
  await expect(page.getByText('On for this device.')).toBeVisible();

  // Jordan's earlier email was already an alert, so nothing is sent for it.
  expect((await notifyNow()).notified).toBe(0);
  expect(await pushes()).toEqual([]);

  await deliver({
    from: 'Jordan Lee <jordan.lee@example.com>',
    subject: 'Running late',
    text: 'Be there in ten.',
    receivedAt: new Date().toISOString(),
  });
  await syncNow();
  expect((await notifyNow()).notified).toBe(1);
  expect(await pushes()).toEqual([expect.objectContaining({ path: '/push/this-device' })]);
});

test('saves which alerts notify, and quiet hours', async ({ page }) => {
  await page.goto('/settings');
  const section = page.getByRole('region', { name: 'Notifications', exact: true });
  await section.getByRole('checkbox', { name: 'Bills due soon' }).uncheck();
  await section.getByRole('checkbox', { name: /^Quiet hours/ }).check();
  await section.getByLabel('From').fill('21:30');
  await section.getByLabel('Until').fill('06:45');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();

  await page.reload();
  await expect(section.getByRole('checkbox', { name: 'Bills due soon' })).not.toBeChecked();
  await expect(section.getByLabel('From')).toHaveValue('21:30');
  await expect(section.getByLabel('Until')).toHaveValue('06:45');
});
