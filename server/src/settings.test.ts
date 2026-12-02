import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from './db/client.js';
import { settings } from './db/schema.js';
import { getTestDatabaseUrl } from './env.js';
import {
  DEFAULT_SETTINGS,
  getAppSettings,
  setAppSetting,
  settingProblem,
  settingsProblem,
} from './settings.js';
import { resetDb } from './test/reset-db.js';

const { db, close } = createDb(getTestDatabaseUrl());
beforeEach(() => resetDb(db));
afterAll(() => close());

describe('settings', () => {
  it('starts with neutral defaults', async () => {
    expect(await getAppSettings(db)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({
      model: 'qwen3.6:35b',
      confidenceThreshold: 0.7,
      retentionMonths: 12,
      alertVip: true,
      alertSecurity: true,
      alertBills: true,
      alertPriority: true,
      billDueDays: 3,
      alertRecruiter: true,
      recruiterMinPay: null,
      recruiterCurrency: 'USD',
      recruiterLocations: [],
      recruiterRemoteOk: false,
      pushVip: true,
      pushSecurity: true,
      pushBills: true,
      pushPriority: true,
      pushRecruiter: true,
      quietHours: false,
      quietStart: '22:00',
      quietEnd: '07:00',
    });
  });

  it('saves and reads back each setting', async () => {
    await setAppSetting(db, 'model', 'qwen3:8b');
    await setAppSetting(db, 'confidenceThreshold', 0.8);
    await setAppSetting(db, 'retentionMonths', 6);
    await setAppSetting(db, 'quietStart', '21:15');
    await setAppSetting(db, 'quietEnd', '06:30');
    await setAppSetting(db, 'alertSecurity', false);
    await setAppSetting(db, 'billDueDays', 7);
    await setAppSetting(db, 'recruiterMinPay', 180_000);
    await setAppSetting(db, 'recruiterCurrency', 'EUR');
    await setAppSetting(db, 'recruiterLocations', ['Seattle', 'Pacific time']);
    await setAppSetting(db, 'recruiterRemoteOk', true);
    expect(await getAppSettings(db)).toEqual({
      ...DEFAULT_SETTINGS,
      model: 'qwen3:8b',
      confidenceThreshold: 0.8,
      retentionMonths: 6,
      quietStart: '21:15',
      quietEnd: '06:30',
      alertSecurity: false,
      billDueDays: 7,
      recruiterMinPay: 180_000,
      recruiterCurrency: 'EUR',
      recruiterLocations: ['Seattle', 'Pacific time'],
      recruiterRemoteOk: true,
    });
    await setAppSetting(db, 'recruiterMinPay', null);
    await setAppSetting(db, 'recruiterLocations', []);
    expect(await getAppSettings(db)).toMatchObject({
      recruiterMinPay: null,
      recruiterLocations: [],
    });
  });

  it('refuses values outside their range', async () => {
    expect(settingProblem('confidenceThreshold', 1.5)).toMatch(/between 0.5 and 0.95/);
    expect(settingProblem('retentionMonths', 0)).toMatch(/between 1 and 120/);
    expect(settingProblem('retentionMonths', 2.5)).toMatch(/between 1 and 120/);
    expect(settingProblem('model', 'not a model!')).toMatch(/model name/);
    expect(settingProblem('quietStart', '7am')).toMatch(/such as 07:00/);
    expect(settingProblem('quietEnd', '24:00')).toMatch(/such as 07:00/);
    expect(settingProblem('billDueDays', 15)).toMatch(/between 1 and 14/);
    expect(settingProblem('recruiterMinPay', 150_000.5)).toMatch(/whole number/);
    expect(settingProblem('recruiterMinPay', 0)).toMatch(/whole number/);
    expect(settingProblem('recruiterCurrency', 'usd')).toMatch(/three-letter/);
    expect(settingProblem('recruiterLocations', ['a\nb'])).toMatch(/up to 20 places/);
    expect(settingProblem('recruiterLocations', ['x'.repeat(61)])).toMatch(/up to 20 places/);
    expect(settingProblem('alertVip', 'yes' as unknown as boolean)).toMatch(/on or off/);
    await expect(setAppSetting(db, 'retentionMonths', 0)).rejects.toThrow();
  });

  it('falls back to the default when a stored value is unusable', async () => {
    await db.insert(settings).values({ key: 'retention_months', value: 'forever' });
    expect((await getAppSettings(db)).retentionMonths).toBe(12);
    await db.insert(settings).values({ key: 'alert_vip', value: 'maybe' });
    expect((await getAppSettings(db)).alertVip).toBe(true);
  });

  it('falls back to the default quiet hours if the stored ones start and end together', async () => {
    await setAppSetting(db, 'quietStart', '07:00');
    expect(await getAppSettings(db)).toMatchObject({ quietStart: '22:00', quietEnd: '07:00' });
  });

  it('wants quiet hours to start and end at different times', () => {
    expect(settingsProblem({ ...DEFAULT_SETTINGS, quietStart: '07:00' })).toMatch(/different/);
    expect(settingsProblem(DEFAULT_SETTINGS)).toBeNull();
  });

  it('ignores the digest times older versions saved', async () => {
    await db.insert(settings).values([
      { key: 'digest_morning', value: '06:00' },
      { key: 'digest_evening', value: '20:00' },
    ]);
    expect(await getAppSettings(db)).toEqual(DEFAULT_SETTINGS);
  });
});
