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
}

export const DEFAULT_SETTINGS: AppSettings = {
  model: 'qwen3.6:35b',
  confidenceThreshold: 0.7,
  retentionMonths: 12,
};

const KEYS: Record<keyof AppSettings, string> = {
  model: 'model',
  confidenceThreshold: 'confidence_threshold',
  retentionMonths: 'retention_months',
};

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
  }
  return 'Unknown setting.';
}

function parse<K extends keyof AppSettings>(key: K, raw: string | undefined): AppSettings[K] {
  const fallback = DEFAULT_SETTINGS[key];
  if (raw === undefined) return fallback;
  const value = (typeof fallback === 'number' ? Number(raw) : raw) as AppSettings[K];
  return settingProblem(key, value) === null ? value : fallback;
}

export async function getAppSettings(db: Db): Promise<AppSettings> {
  const rows = await db
    .select()
    .from(settings)
    .where(inArray(settings.key, Object.values(KEYS)));
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  return {
    model: parse('model', stored.get(KEYS.model)),
    confidenceThreshold: parse('confidenceThreshold', stored.get(KEYS.confidenceThreshold)),
    retentionMonths: parse('retentionMonths', stored.get(KEYS.retentionMonths)),
  };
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
