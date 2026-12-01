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
  alertRecruiter: boolean;
  /** Recruiter criteria: minimum pay per year in `recruiterCurrency`, or null when not set. */
  recruiterMinPay: number | null;
  recruiterCurrency: string;
  /** Places that suit; a job matches if its location mentions one. */
  recruiterLocations: string[];
  /** A remote role suits wherever it's based. */
  recruiterRemoteOk: boolean;
  /** Which kinds of Priority alert also send a push notification. */
  pushVip: boolean;
  pushSecurity: boolean;
  pushBills: boolean;
  pushPriority: boolean;
  pushRecruiter: boolean;
  /** Notifications wait during quiet hours (HH:MM, may cross midnight) and arrive together after. */
  quietHours: boolean;
  quietStart: string;
  quietEnd: string;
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
  alertRecruiter: 'alert_recruiter',
  recruiterMinPay: 'recruiter_min_pay',
  recruiterCurrency: 'recruiter_currency',
  recruiterLocations: 'recruiter_locations',
  recruiterRemoteOk: 'recruiter_remote_ok',
  pushVip: 'push_vip',
  pushSecurity: 'push_security',
  pushBills: 'push_bills',
  pushPriority: 'push_priority',
  pushRecruiter: 'push_recruiter',
  quietHours: 'quiet_hours',
  quietStart: 'quiet_start',
  quietEnd: 'quiet_end',
};

export const MAX_LOCATIONS = 20;
export const MAX_LOCATION_LENGTH = 60;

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
    case 'quietStart':
    case 'quietEnd':
      return typeof value === 'string' && TIME.test(value)
        ? null
        : 'Enter a time as hours and minutes, such as 07:00.';
    case 'alertVip':
    case 'alertSecurity':
    case 'alertBills':
    case 'alertPriority':
    case 'alertRecruiter':
    case 'recruiterRemoteOk':
    case 'pushVip':
    case 'pushSecurity':
    case 'pushBills':
    case 'pushPriority':
    case 'pushRecruiter':
    case 'quietHours':
      return typeof value === 'boolean' ? null : 'Choose on or off.';
    case 'recruiterMinPay':
      return value === null ||
        (Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 100_000_000)
        ? null
        : 'Enter a minimum yearly pay as a whole number, or leave it empty.';
    case 'recruiterCurrency':
      return typeof value === 'string' && /^[A-Z]{3}$/.test(value)
        ? null
        : 'Enter a three-letter currency code, such as USD.';
    case 'recruiterLocations':
      return Array.isArray(value) &&
        value.length <= MAX_LOCATIONS &&
        value.every(
          (place) =>
            typeof place === 'string' &&
            place.trim() !== '' &&
            place.length <= MAX_LOCATION_LENGTH &&
            !/[\r\n]/.test(place),
        )
        ? null
        : `Enter up to ${MAX_LOCATIONS} places, each up to ${MAX_LOCATION_LENGTH} characters.`;
    case 'billDueDays':
      return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 14
        ? null
        : 'Choose between 1 and 14 days.';
  }
  return 'Unknown setting.';
}

/** Checks settings that depend on each other, once each is fine on its own. */
export function settingsProblem(values: AppSettings): string | null {
  if (values.digestMorning >= values.digestEvening) {
    return 'The morning digest has to come before the evening one.';
  }
  if (values.quietStart === values.quietEnd)
    return 'Quiet hours need to start and end at different times.';
  return null;
}

/** How a setting is stored as text: lists one item per line, an empty value as ''. */
function stored(value: AppSettings[keyof AppSettings]): string {
  if (Array.isArray(value)) return value.join('\n');
  return value === null ? '' : String(value);
}

function parse<K extends keyof AppSettings>(key: K, raw: string | undefined): AppSettings[K] {
  const fallback = DEFAULT_SETTINGS[key];
  if (raw === undefined) return fallback;
  if (key === 'recruiterMinPay') {
    const value = (raw === '' ? null : Number(raw)) as AppSettings[K];
    return settingProblem(key, value) === null ? value : fallback;
  }
  if (key === 'recruiterLocations') {
    const value = (raw === '' ? [] : raw.split('\n')) as AppSettings[K];
    return settingProblem(key, value) === null ? value : fallback;
  }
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
  if (values.digestMorning >= values.digestEvening) {
    values.digestMorning = DEFAULT_SETTINGS.digestMorning;
    values.digestEvening = DEFAULT_SETTINGS.digestEvening;
  }
  if (values.quietStart === values.quietEnd) {
    values.quietStart = DEFAULT_SETTINGS.quietStart;
    values.quietEnd = DEFAULT_SETTINGS.quietEnd;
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
    .values({ key: KEYS[key], value: stored(value) })
    .onConflictDoUpdate({ target: settings.key, set: { value: stored(value) } });
}
