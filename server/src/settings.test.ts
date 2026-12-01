import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from './db/client.js';
import { settings } from './db/schema.js';
import { getTestDatabaseUrl } from './env.js';
import { DEFAULT_SETTINGS, getAppSettings, setAppSetting, settingProblem } from './settings.js';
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
    });
  });

  it('saves and reads back each setting', async () => {
    await setAppSetting(db, 'model', 'qwen3:8b');
    await setAppSetting(db, 'confidenceThreshold', 0.8);
    await setAppSetting(db, 'retentionMonths', 6);
    expect(await getAppSettings(db)).toEqual({
      model: 'qwen3:8b',
      confidenceThreshold: 0.8,
      retentionMonths: 6,
    });
  });

  it('refuses values outside their range', async () => {
    expect(settingProblem('confidenceThreshold', 1.5)).toMatch(/between 0.5 and 0.95/);
    expect(settingProblem('retentionMonths', 0)).toMatch(/between 1 and 120/);
    expect(settingProblem('retentionMonths', 2.5)).toMatch(/between 1 and 120/);
    expect(settingProblem('model', 'not a model!')).toMatch(/model name/);
    await expect(setAppSetting(db, 'retentionMonths', 0)).rejects.toThrow();
  });

  it('falls back to the default when a stored value is unusable', async () => {
    await db.insert(settings).values({ key: 'retention_months', value: 'forever' });
    expect((await getAppSettings(db)).retentionMonths).toBe(12);
  });
});
