import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isMain, runCli, UserError } from './cli.js';
import type { Category } from './categories.js';
import { createDb } from './db/client.js';
import { getDatabaseUrl, getOllamaUrl } from './env.js';
import { emailForModel } from './model/email-text.js';
import { createModelClient, type ModelClient } from './model/ollama.js';
import { DEFAULT_SETTINGS, getAppSettings } from './settings.js';
import type { MessageContent } from './gmail/content.js';

/*
 * `npm run model:check`: confirms Ollama is running on this Mac with the chosen model, that the
 * model is local rather than a cloud model, and how fast it sorts three made-up emails.
 * `-- --model <name>` tries another model without changing the setting.
 */

const sample = (
  subject: string,
  fromName: string,
  fromAddress: string,
  text: string,
): MessageContent => ({
  id: 'sample',
  subject,
  fromName,
  fromAddress,
  to: 'you@example.com',
  receivedAt: '2026-11-30T15:00:00.000Z',
  html: null,
  text,
  hasEmbeddedImages: false,
  attachments: [],
});

/** Made-up emails with an obvious answer each. */
export const SAMPLES: Array<{ expected: Category; email: MessageContent }> = [
  {
    expected: 'recruiter',
    email: sample(
      'Staff PM role at Acme (remote)',
      'Pat Lee',
      'pat@acme.example',
      'Hi, I lead product hiring at Acme. We have a remote Staff Product Manager opening paying ' +
        '$210,000 to $240,000 a year. Would you be open to a 20-minute call next week?',
    ),
  },
  {
    expected: 'needs_you',
    email: sample(
      'Field trip form due Friday',
      'Ms. Rivera',
      'rivera@school.example',
      'Hello families, please sign and return the permission slip for the aquarium field trip by ' +
        'Friday, December 4. Reply to let me know if your child needs a packed lunch.',
    ),
  },
  {
    expected: 'newsletters',
    email: sample(
      'Acme Weekly: 5 tips for winter',
      'Acme',
      'news@acme.example',
      'This week: five ways to winter-proof your home, plus 20% off all heaters through Sunday. ' +
        'You are receiving this because you subscribed. Unsubscribe or manage preferences.',
    ),
  },
];

export interface ModelCheckDeps {
  client: ModelClient;
  model: string;
  url: string;
  log: (text: string) => void;
  /** Reads Ollama's server settings file; null when there isn't one. */
  readServerConfig: () => Promise<string | null>;
}

export async function checkModel(deps: ModelCheckDeps) {
  const { log } = deps;
  log(`Checking Ollama at ${deps.url} with the model ${deps.model}…`);
  const info = await deps.client.check(deps.model);
  const size = [info.parameterSize, info.quantization].filter(Boolean).join(', ');
  log(`✓ ${info.name} is downloaded and runs on this Mac${size ? ` (${size})` : ''}.`);

  let cloudOff = false;
  const config = await deps.readServerConfig();
  if (config) {
    try {
      cloudOff =
        (JSON.parse(config) as { disable_ollama_cloud?: unknown }).disable_ollama_cloud === true;
    } catch {
      cloudOff = false;
    }
  }
  log(
    cloudOff
      ? '✓ Ollama’s cloud features are turned off.'
      : '! Ollama’s cloud features are on. The app never uses cloud models, but turning them off ' +
          'is safer; see docs/self-hosting.md.',
  );

  log('Sorting three made-up emails:');
  let right = 0;
  for (const { expected, email } of SAMPLES) {
    const result = await deps.client.classify(info, emailForModel(email));
    const ok = result.category === expected;
    if (ok) right += 1;
    log(
      `  ${ok ? '✓' : '✗'} “${email.subject}”: ${result.category} ` +
        `(${Math.round(result.confidence * 100)}% sure, ${(result.durationMs / 1000).toFixed(1)}s)` +
        (ok ? '' : `; expected ${expected}`),
    );
  }
  if (right < SAMPLES.length) {
    throw new UserError(
      `The model sorted ${right} of ${SAMPLES.length} made-up emails as expected. It runs, but ` +
        'may not sort well; try a larger model.',
    );
  }
  log('The local model is ready.');
}

/** The model to check: `--model <name>`, else the app's setting, else the default. */
async function chosenModel(argv: string[]): Promise<string> {
  const flag = argv.indexOf('--model');
  if (flag !== -1) {
    const name = argv[flag + 1];
    if (!name) throw new UserError('Give a model name after --model, such as --model qwen3:8b');
    return name;
  }
  try {
    const { db, close } = createDb(getDatabaseUrl());
    try {
      return (await getAppSettings(db)).model;
    } finally {
      await close();
    }
  } catch {
    return DEFAULT_SETTINGS.model;
  }
}

if (isMain(import.meta.url)) {
  runCli(async () => {
    const url = getOllamaUrl();
    await checkModel({
      client: createModelClient({ url }),
      model: await chosenModel(process.argv.slice(2)),
      url,
      log: console.log,
      readServerConfig: () =>
        readFile(join(homedir(), '.ollama', 'server.json'), 'utf8').catch(() => null),
    });
  });
}
