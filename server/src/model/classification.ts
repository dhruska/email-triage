import { CATEGORIES, isCategory, type Category } from '../categories.js';

/*
 * What the local model returns for one email. Ollama is asked to follow JSON_SCHEMA (structured
 * output), and the reply is checked again here: anything that doesn't fit is a failure, never a
 * guess.
 */

export const SUMMARY_MAX = 200;

export interface Amount {
  value: number;
  /** An ISO 4217 code, such as USD. */
  currency: string;
}

export interface RecruiterPay {
  min: number | null;
  max: number | null;
  currency: string;
  period: 'year' | 'month' | 'hour';
}

/** Details of recruiter outreach, kept for the recruiter log (Milestone 6). */
export interface RecruiterDetails {
  company: string | null;
  role: string | null;
  level: string | null;
  pay: RecruiterPay | null;
  location: string | null;
  remote: boolean | null;
}

export interface Classification {
  category: Category;
  /** How sure the model is, from 0 to 1. */
  confidence: number;
  /** One line, for the inbox and Today. */
  summary: string;
  flags: {
    /** A real person with a deadline or a direct question; never cold outreach. */
    priority: boolean;
    /** A due date, as YYYY-MM-DD. */
    deadline: string | null;
    amount: Amount | null;
  };
  recruiter: RecruiterDetails | null;
}

const nullable = (schema: object) => ({ anyOf: [schema, { type: 'null' }] });

/** Recruiter details: each field null when the email doesn't say. */
export const RECRUITER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['company', 'role', 'level', 'pay', 'location', 'remote'],
  properties: {
    company: nullable({ type: 'string' }),
    role: nullable({ type: 'string' }),
    level: nullable({ type: 'string' }),
    pay: nullable({
      type: 'object',
      additionalProperties: false,
      required: ['min', 'max', 'currency', 'period'],
      properties: {
        min: nullable({ type: 'number' }),
        max: nullable({ type: 'number' }),
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        period: { type: 'string', enum: ['year', 'month', 'hour'] },
      },
    }),
    location: nullable({ type: 'string' }),
    remote: nullable({ type: 'boolean' }),
  },
} as const;

/** The JSON schema Ollama constrains the model's reply to. */
export const JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['category', 'confidence', 'summary', 'flags', 'recruiter'],
  properties: {
    category: { type: 'string', enum: [...CATEGORIES] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    summary: { type: 'string', maxLength: SUMMARY_MAX },
    flags: {
      type: 'object',
      additionalProperties: false,
      required: ['priority', 'deadline', 'amount'],
      properties: {
        priority: { type: 'boolean' },
        deadline: nullable({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
        amount: nullable({
          type: 'object',
          additionalProperties: false,
          required: ['value', 'currency'],
          properties: {
            value: { type: 'number' },
            currency: { type: 'string', pattern: '^[A-Z]{3}$' },
          },
        }),
      },
    },
    recruiter: nullable(RECRUITER_SCHEMA),
  },
} as const;

/** Thrown when the model's reply doesn't fit the schema. Its message never quotes the reply. */
export class BadReplyError extends Error {
  override name = 'BadReplyError';
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function fail(what: string): never {
  throw new BadReplyError(`The model's reply had ${what}`);
}

/** A short single-line string, or null for empty. */
function text(value: unknown, field: string, max = 120): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') fail(`a ${field} that isn't text`);
  const line = value.replace(/\s+/g, ' ').trim();
  return line === '' ? null : line.slice(0, max);
}

function finiteOrNull(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`a ${field} that isn't a number`);
  return value;
}

function currency(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value.trim().toUpperCase())) {
    fail('a currency that isn’t a three-letter code');
  }
  return value.trim().toUpperCase();
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function readAmount(value: unknown): Amount | null {
  if (value === null || value === undefined) return null;
  if (!isObject(value)) fail('an amount that isn’t an object');
  const amount = finiteOrNull(value.value, 'amount');
  if (amount === null) return null;
  return { value: amount, currency: currency(value.currency) };
}

/** Checks recruiter details, from the model or typed by hand; null when there are none. */
export function readRecruiter(value: unknown): RecruiterDetails | null {
  if (value === null || value === undefined) return null;
  if (!isObject(value)) fail('recruiter details that aren’t an object');
  let pay: RecruiterPay | null = null;
  if (value.pay !== null && value.pay !== undefined) {
    if (!isObject(value.pay)) fail('pay that isn’t an object');
    const period = value.pay.period;
    if (period !== 'year' && period !== 'month' && period !== 'hour') fail('an unknown pay period');
    const min = finiteOrNull(value.pay.min, 'minimum pay');
    const max = finiteOrNull(value.pay.max, 'maximum pay');
    if (min !== null || max !== null) {
      pay = { min, max, currency: currency(value.pay.currency), period };
    }
  }
  if (value.remote !== null && value.remote !== undefined && typeof value.remote !== 'boolean') {
    fail('a remote value that isn’t true or false');
  }
  return {
    company: text(value.company, 'company'),
    role: text(value.role, 'role'),
    level: text(value.level, 'level'),
    pay,
    location: text(value.location, 'location'),
    remote: (value.remote as boolean | null | undefined) ?? null,
  };
}

/** Checks a reply against the schema and returns it in the app's shape. */
export function parseClassification(reply: string): Classification {
  let data: unknown;
  try {
    data = JSON.parse(reply);
  } catch {
    fail('text that isn’t JSON');
  }
  if (!isObject(data)) fail('JSON that isn’t an object');
  if (!isCategory(data.category)) fail('an unknown category');
  const confidence = data.confidence;
  if (typeof confidence !== 'number' || !(confidence >= 0 && confidence <= 1)) {
    fail('a confidence outside 0 to 1');
  }
  if (typeof data.summary !== 'string') fail('no summary');
  if (!isObject(data.flags)) fail('no flags');
  const { priority, deadline } = data.flags;
  if (typeof priority !== 'boolean') fail('a priority flag that isn’t true or false');
  if (deadline !== null && deadline !== undefined && typeof deadline !== 'string') {
    fail('a deadline that isn’t text');
  }

  const category = data.category;
  return {
    category,
    confidence,
    summary: data.summary.replace(/\s+/g, ' ').trim().slice(0, SUMMARY_MAX),
    flags: {
      priority,
      // A deadline that isn't a real date is dropped rather than failing the whole reply.
      deadline: typeof deadline === 'string' && isRealDate(deadline) ? deadline : null,
      amount: readAmount(data.flags.amount),
    },
    // Recruiter details only make sense for recruiter outreach.
    recruiter: category === 'recruiter' ? readRecruiter(data.recruiter) : null,
  };
}

/** Checks a reply to the details-only request (extractRecruiter) and returns the details. */
export function parseRecruiterReply(reply: string): RecruiterDetails {
  let data: unknown;
  try {
    data = JSON.parse(reply);
  } catch {
    fail('text that isn’t JSON');
  }
  return (
    readRecruiter(data) ?? {
      company: null,
      role: null,
      level: null,
      pay: null,
      location: null,
      remote: null,
    }
  );
}
