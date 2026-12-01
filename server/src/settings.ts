import { inArray } from 'drizzle-orm';
import type { Db } from './db/client.js';
import { settings } from './db/schema.js';
import { isModelName } from './model/names.js';

/*
 * The app's own settings, stored in the database with neutral defaults. Nothing about a
 * particular person belongs in code.
 */

export interface AppSettings {
  /** The Ollama model that sorts mail. */
  model: string;
  /** Under this, mail stays Unsorted with the model's guess shown. */
  confidenceThreshold: number;
  /** Months after leaving the inbox before an email's summary and snippet are cleared. */
  retentionMonths: number;
  /** When the morning and evening digests begin, as HH:MM in the Mac's time zone. */
  digestMorning: string;
  digestEvening: string;
  /** Which Priority alerts are on. */
  alertVip: boolean;
  alertSecurity: boolean;
  alertBills: boolean;
  alertPriority: boolean;
  /** How many days ahead a bill's due date raises an alert. */
  billDueDays: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  model: 'qwen3.6:35b',
  confidenceThreshold: 0.7,
  retentionMonths: 12,
  digestMorning: '07:00',
  digestEvening: '18:00',
  alertVip: true,
  alertSecurity: true,
  alertBills: true,
  alertPriority: true,
  billDueDays: 3,
};

const KEYS: Record<keyof AppSettings, string> = {
  model: 'model',
  confidenceThreshold: 'confidence_threshold',
  retentionMonths: 'retention_months',
  digestMorning: 'digest_morning',
  digestEvening: 'digest_evening',
  alertVip: 'alert_vip',
  alertSecurity: 'alert_security',
  alertBills: 'alert_bills',
  alertPriority: 'alert_priority',
  billDueDays: 'bill_due_days',
};

export const SETTING_NAMES = Object.keys(KEYS) as Array<keyof AppSettings>;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Checks a value, returning a message saying what's wrong, or null when it's fine. */
export function settingProblem<K extends keyof AppSettings>(
  key: K,
  value: AppSettings[K],
): string | null {
  switch (key) {
    case 'model':
      return isModelName(String(value)) ? null : 'Enter an Ollama model name, such as qwen3.6:35b.';
    case 'confidenceThreshold':
      return typeof value === 'number' && value >= 0.5 && value <= 0.95
        ? null
        : 'Choose a confidence between 0.5 and 0.95.';
    case 'retentionMonths':
      return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 120
        ? null
        : 'Choose between 1 and 120 months.';
    case 'digestMorning':
    case 'digestEvening':
      return typeof value === 'string' && TIME.test(value)
        ? null
        : 'Enter a time as hours and minutes, such as 07:00.';
    case 'alertVip':
    case 'alertSecurity':
    case 'alertBills':
    case 'alertPriority':
      return typeof value === 'boolean' ? null : 'Choose on or off.';
    case 'billDueDays':
      return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 14
        ? null
        : 'Choose between 1 and 14 days.';
  }
  return 'Unknown setting.';
}

/** Checks settings that depend on each other, once each is fine on its own. */
export function settingsProblem(values: AppSettings): string | null {
  return values.digestMorning < values.digestEvening
    ? null
    : 'The morning digest has to come before the evening one.';
}

function parse<K extends keyof AppSettings>(key: K, raw: string | undefined): AppSettings[K] {
  const fallback = DEFAULT_SETTINGS[key];
  if (raw === undefined) return fallback;
  const value = (
    typeof fallback === 'number'
      ? Number(raw)
      : typeof fallback === 'boolean'
        ? raw === 'true'
          ? true
          : raw === 'false'
            ? false
            : raw
        : raw
  ) as AppSettings[K];
  return settingProblem(key, value) === null ? value : fallback;
}

export async function getAppSettings(db: Db): Promise<AppSettings> {
  const rows = await db
    .select()
    .from(settings)
    .where(inArray(settings.key, Object.values(KEYS)));
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const values = Object.fromEntries(
    SETTING_NAMES.map((name) => [name, parse(name, stored.get(KEYS[name]))]),
  ) as unknown as AppSettings;
  // Times saved one at a time could cross; fall back to the defaults rather than a broken digest.
  if (settingsProblem(values)) {
    values.digestMorning = DEFAULT_SETTINGS.digestMorning;
    values.digestEvening = DEFAULT_SETTINGS.digestEvening;
  }
  return values;
}

/** Saves one setting after checking it. */
export async function setAppSetting<K extends keyof AppSettings>(
  db: Db,
  key: K,
  value: AppSettings[K],
) {
  const problem = settingProblem(key, value);
  if (problem) throw new Error(problem);
  await db
    .insert(settings)
    .values({ key: KEYS[key], value: String(value) })
    .onConflictDoUpdate({ target: settings.key, set: { value: String(value) } });
}
