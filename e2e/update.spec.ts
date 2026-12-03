import { expect, test, type Page } from '@playwright/test';

/*
 * The browser tests' server is a development one, with no update job, so the update itself is
 * scripted here: these check what Settings shows at each stage. The server side is covered by
 * server/src/routes/update.test.ts.
 */

const OLD = { commit: 'aaa1111aaaa', date: '2026-12-01T10:00:00Z', title: 'Older version' };
const NEW = { commit: 'bbb2222bbbb', date: '2026-12-03T10:00:00Z', title: 'Add a thing' };
const LOG = '~/Library/Logs/EmailTriage/com.emailtriage.updater.log';

test('shows the running version, and that updating works only on the always-on Mac', async ({
  page,
}) => {
  await page.goto('/settings');
  const section = page.getByRole('region', { name: 'App version' });
  await expect(section.getByText(/^Running [0-9a-f]{7}, /)).toBeVisible();
  await expect(section.getByText(/works only on the always-on Mac/)).toBeVisible();
  await expect(section.getByRole('button', { name: 'Check for updates' })).toHaveCount(0);
});

/** Scripts the update routes: each GET returns what `next` gives at that moment. */
async function scriptUpdates(page: Page, next: () => object | 'down') {
  await page.route('**/api/update', (route) => {
    const body = next();
    return body === 'down'
      ? route.fulfill({ status: 502, body: '' })
      : route.fulfill({ json: body });
  });
  await page.route('**/api/update/check', (route) =>
    route.fulfill({
      json: { current: OLD, pending: [NEW, { ...NEW, commit: 'ccc', title: 'Fix a typo' }] },
    }),
  );
  await page.route('**/api/update/start', (route) =>
    route.fulfill({ json: { requestedAt: new Date(Date.now() - 1000).toISOString() } }),
  );
}

const statusAt = (state: string, step: string, extra: object = {}) => ({
  state,
  step,
  from: OLD.commit,
  to: NEW.commit,
  startedAt: new Date().toISOString(),
  finishedAt: state === 'running' ? null : new Date().toISOString(),
  onPreviousVersion: false,
  ...extra,
});

test('checks for updates, follows the update through the restart, and reloads on the new version', async ({
  page,
}) => {
  let stage: 'idle' | 'building' | 'restarting' | 'done' = 'idle';
  await scriptUpdates(page, () => {
    const base = { available: true, logPath: LOG, running: stage === 'building' };
    if (stage === 'idle') return { ...base, current: OLD, status: null };
    if (stage === 'building')
      return { ...base, current: OLD, status: statusAt('running', 'build') };
    if (stage === 'restarting') return 'down';
    return { ...base, current: NEW, status: statusAt('succeeded', 'start') };
  });

  await page.goto('/settings');
  const section = page.getByRole('region', { name: 'App version' });
  await expect(section.getByText('Running aaa1111, Older version')).toBeVisible();

  await section.getByRole('button', { name: 'Check for updates' }).click();
  await expect(section.getByText('2 changes on GitHub since this version:')).toBeVisible();
  await expect(section.getByRole('listitem')).toHaveText(['Add a thing', 'Fix a typo']);

  stage = 'building';
  await section.getByRole('button', { name: 'Update now' }).click();
  await expect(section.getByRole('status')).toContainText('Building…');

  stage = 'restarting';
  await expect(section.getByRole('status')).toContainText('Restarting…');

  stage = 'done';
  await page.waitForEvent('load');
  await expect(section.getByText('Running bbb2222, Add a thing')).toBeVisible();
  await expect(section.getByText('Last updated just now, to bbb2222.')).toBeVisible();
});

test('says where an update stopped, and that the previous version is still running', async ({
  page,
}) => {
  let stage: 'idle' | 'failed' = 'idle';
  await scriptUpdates(page, () => ({
    available: true,
    logPath: LOG,
    running: false,
    current: OLD,
    status: stage === 'idle' ? null : statusAt('failed', 'build', { onPreviousVersion: true }),
  }));

  await page.goto('/settings');
  const section = page.getByRole('region', { name: 'App version' });
  await section.getByRole('button', { name: 'Check for updates' }).click();
  stage = 'failed';
  await section.getByRole('button', { name: 'Update now' }).click();
  await expect(section.getByRole('alert')).toHaveText(
    `The last update stopped at “Building”. Email Triage is still on the version it started from. Details are in ${LOG} on the Mac.`,
  );
  await expect(section.getByRole('button', { name: 'Check for updates' })).toBeVisible();
});

test('says up to date when nothing is new', async ({ page }) => {
  await scriptUpdates(page, () => ({
    available: true,
    logPath: LOG,
    running: false,
    current: OLD,
    status: null,
  }));
  await page.route('**/api/update/check', (route) =>
    route.fulfill({ json: { current: OLD, pending: [] } }),
  );
  await page.goto('/settings');
  const section = page.getByRole('region', { name: 'App version' });
  await section.getByRole('button', { name: 'Check for updates' }).click();
  await expect(section.getByText('You’re up to date.')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Update now' })).toHaveCount(0);
});
