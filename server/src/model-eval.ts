import { and, desc, eq, isNotNull, or } from 'drizzle-orm';
import { isMain, runCli, UserError } from './cli.js';
import { CATEGORIES, isCategory, type Category } from './categories.js';
import { loadExamples } from './classify/store.js';
import { createDb, type Db } from './db/client.js';
import { messages } from './db/schema.js';
import { getDatabaseUrl, getFakeGmailUrl, getOllamaUrl } from './env.js';
import type { GmailClient } from './gmail/api.js';
import { connectGmail } from './gmail/connection.js';
import { createKeychain } from './gmail/keychain.js';
import { createRateLimiter, WORKER_UNITS_PER_MINUTE } from './gmail/rate-limiter.js';
import { emailForModel } from './model/email-text.js';
import { createModelClient, ModelError, type ModelClient } from './model/ollama.js';
import { getAppSettings } from './settings.js';

/*
 * `npm run model:eval`: measures how well the model sorts your own mail, using the emails you
 * sorted by hand or with a sender rule as the answers. Each body is fetched from Gmail, sorted and
 * let go; nothing is saved, and only counts are printed, never subjects or senders.
 * Options: --limit <n> (default 50), --model <name> to try another model.
 */

const CATEGORY_LABELS: Record<Category, string> = {
  needs_you: 'Needs you',
  bills: 'Bills & statements',
  security: 'Security',
  recruiter: 'Recruiter',
  receipts: 'Receipts',
  orders: 'Orders & shipping',
  newsletters: 'Newsletters & promos',
  fyi: 'FYI',
  spam: 'Spam',
};

const BANDS = [
  { name: '90% sure or more', min: 0.9 },
  { name: '70 to 89% sure', min: 0.7 },
  { name: '50 to 69% sure', min: 0.5 },
  { name: 'under 50% sure', min: 0 },
];

export interface EvalDeps {
  db: Db;
  gmail: GmailClient;
  model: ModelClient;
  modelName: string;
  limit: number;
  log: (text: string) => void;
}

const percent = (part: number, whole: number) =>
  whole === 0 ? '–' : `${Math.round((part / whole) * 100)}%`;

export async function evaluateModel(deps: EvalDeps) {
  const { db, log } = deps;
  const answers = await db
    .select({ id: messages.id, category: messages.category })
    .from(messages)
    .where(
      and(
        isNotNull(messages.category),
        or(eq(messages.categorySetBy, 'user'), eq(messages.categoryRule, 'sender-rule')),
      ),
    )
    .orderBy(desc(messages.receivedAt))
    .limit(deps.limit);
  if (answers.length === 0) {
    throw new UserError(
      'There’s nothing to measure against yet. Sort some mail by hand in the app, or add sender ' +
        'rules, then run this again.',
    );
  }

  const info = await deps.model.check(deps.modelName);
  const [examples, { confidenceThreshold }] = await Promise.all([
    loadExamples(db),
    getAppSettings(db),
  ]);
  log(`Measuring ${info.name} against ${answers.length} email(s) you sorted…`);

  const byCategory = new Map<Category, { total: number; right: number }>();
  const byBand = BANDS.map(() => ({ total: 0, right: 0 }));
  let right = 0;
  let measured = 0;
  let unsure = 0;
  let failed = 0;
  let gone = 0;
  let totalMs = 0;

  for (const answer of answers) {
    if (!isCategory(answer.category)) continue;
    const content = await deps.gmail.messageContent(answer.id);
    if (!content) {
      gone += 1;
      continue;
    }
    let result;
    try {
      // An email's own example would give the answer away.
      const others = examples.filter((example) => example.messageId !== answer.id);
      result = await deps.model.classify(info, emailForModel(content), others);
    } catch (error) {
      if (
        error instanceof ModelError &&
        ['MODEL_BAD_REPLY', 'MODEL_TIMEOUT'].includes(error.code)
      ) {
        failed += 1;
        continue;
      }
      throw error;
    }
    measured += 1;
    totalMs += result.durationMs;
    const ok = result.category === answer.category;
    if (ok) right += 1;
    if (result.confidence < confidenceThreshold) unsure += 1;
    const tally = byCategory.get(answer.category) ?? { total: 0, right: 0 };
    tally.total += 1;
    if (ok) tally.right += 1;
    byCategory.set(answer.category, tally);
    const band = byBand[BANDS.findIndex((b) => result.confidence >= b.min)]!;
    band.total += 1;
    if (ok) band.right += 1;
  }

  log(`Right: ${right} of ${measured} (${percent(right, measured)})`);
  log('By the category you chose:');
  for (const category of CATEGORIES) {
    const tally = byCategory.get(category);
    if (tally) log(`  ${CATEGORY_LABELS[category]}: ${tally.right} of ${tally.total}`);
  }
  log('By how sure the model was:');
  BANDS.forEach((band, i) => {
    const tally = byBand[i]!;
    if (tally.total > 0) {
      log(`  ${band.name}: ${tally.total} email(s), ${percent(tally.right, tally.total)} right`);
    }
  });
  log(
    `Under the confidence setting (${confidenceThreshold}): ${unsure} email(s) would have stayed ` +
      'Unsorted or kept their rule category.',
  );
  if (measured > 0) log(`Time: ${(totalMs / measured / 1000).toFixed(1)}s per email on average.`);
  if (failed > 0) log(`The model couldn’t answer ${failed} email(s).`);
  if (gone > 0) log(`${gone} email(s) are no longer in Gmail and were skipped.`);
  log('Nothing was saved.');
}

function option(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (!value) throw new UserError(`Give a value after ${name}.`);
  return value;
}

if (isMain(import.meta.url)) {
  runCli(async () => {
    const argv = process.argv.slice(2);
    const limit = Number(option(argv, '--limit') ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw new UserError('--limit must be a whole number from 1 to 500.');
    }
    const { db, close } = createDb(getDatabaseUrl());
    try {
      const gmail = await connectGmail({
        keychain: createKeychain(),
        limiter: createRateLimiter(WORKER_UNITS_PER_MINUTE),
        fakeGmailUrl: getFakeGmailUrl(),
        warn: console.warn,
      });
      await evaluateModel({
        db,
        gmail,
        model: createModelClient({ url: getOllamaUrl() }),
        modelName: option(argv, '--model') ?? (await getAppSettings(db)).model,
        limit,
        log: console.log,
      });
    } finally {
      await close();
    }
  });
}
