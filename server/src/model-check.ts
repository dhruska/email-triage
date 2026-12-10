import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isMain, runCli, UserError } from './cli.js';
import type { Category } from './categories.js';
import { getOllamaModel, getOllamaUrl } from './env.js';
import { answerQuestion } from './ask/agent.js';
import { localTimeZone } from './dates.js';
import { gmailQuery } from './fake-gmail/search.js';
import type { MessageHeaders } from './gmail/api.js';
import { emailForModel } from './model/email-text.js';
import { createModelClient, type ModelClient } from './model/ollama.js';
import type { MessageContent } from './gmail/content.js';

/*
 * `npm run model:check`: confirms Ollama is running on this Mac with the chosen model, that the
 * model is local rather than a cloud model, and how well and how fast it sorts made-up emails,
 * including reading pay and remote from recruiter mail, and whether it can answer a question
 * about them for Ask.
 * `-- --model <name>` tries another model without changing OLLAMA_MODEL in .env.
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
  messageId: null,
  html: null,
  text,
  hasEmbeddedImages: false,
  attachments: [],
});

/** Job details a recruiter sample must come back with. */
interface ExpectedJob {
  /** The top of the pay range, per year in USD. */
  payMax: number;
  /** Checked only when set. */
  remote?: boolean;
}

/** Made-up emails with an obvious answer each. */
export const SAMPLES: Array<{ expected: Category; email: MessageContent; job?: ExpectedJob }> = [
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
    // Pay stated only in the subject, as "up to".
    expected: 'recruiter',
    email: sample(
      'Director of Data Platform at Acme | Up to $180k + bonus',
      'Sam Rivers',
      'sam@talent.example',
      'Hi Pat, Acme is growing its data platform team and your background looks like a strong ' +
        'fit for the director role. Open to a short call this week? Sam',
    ),
    job: { payMax: 180_000 },
  },
  {
    // A follow-up: "up to" pay in the body, and remote with one office hybrid.
    expected: 'recruiter',
    email: sample(
      'Re: Director of Data Platform at Acme',
      'Sam Rivers',
      'sam@talent.example',
      'Hi Pat, following up on the Director of Data Platform role at Acme: up to $180,000 base ' +
        'plus bonus, remote anywhere in the US, with a hybrid option at the Austin office. ' +
        'Worth a chat? Sam',
    ),
    job: { payMax: 180_000, remote: true },
  },
  {
    // Hybrid isn't remote, even with a range in the body.
    expected: 'recruiter',
    email: sample(
      'Engineering Manager, Payments (Denver)',
      'Robin Hale',
      'robin@search.example',
      'Hi Pat, I’m hiring an Engineering Manager for a payments startup. It’s hybrid three days ' +
        'a week in Denver, $190–230K base plus equity. Open to a quick chat? Robin',
    ),
    job: { payMax: 230_000, remote: false },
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

/** A question about the samples with a known answer, for Ask. */
export const ASK_SAMPLE = {
  question: 'When is the field trip permission slip due?',
  sourceSubject: 'Field trip form due Friday',
  answer: /december 4|dec\.? 4|12[-/]0?4/i,
};

/** Ask's tools over the samples: Gmail search, reading and an empty app database. */
function sampleTools() {
  const emails = SAMPLES.map(({ email }, i) => ({ ...email, id: `sample-${i + 1}` }));
  const searchable = emails.map((email) => ({
    email,
    labelIds: new Set<string>(),
    internalDate: Date.parse(email.receivedAt),
    headers: [
      { name: 'From', value: `${email.fromName} <${email.fromAddress}>` },
      { name: 'To', value: email.to },
      { name: 'Subject', value: email.subject },
    ],
    text: email.text ?? '',
  }));
  return {
    search: async (query: string): Promise<MessageHeaders[]> =>
      searchable.filter(gmailQuery(query)).map(({ email }) => ({
        id: email.id,
        threadId: email.id,
        labelIds: [],
        receivedAt: new Date(email.receivedAt),
        snippet: (email.text ?? '').slice(0, 140),
        fromName: email.fromName,
        fromAddress: email.fromAddress,
        toHeader: email.to,
        subject: email.subject,
        listUnsubscribe: null,
        listUnsubscribePost: null,
        listId: null,
        precedence: null,
        autoSubmitted: null,
      })),
    read: async (id: string) => {
      const email = emails.find((e) => e.id === id);
      return email ? emailForModel(email) : null;
    },
    lookup: async () => ({ total: 0, rows: [] }),
  };
}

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

  log(`Sorting ${SAMPLES.length} made-up emails:`);
  let right = 0;
  for (const { expected, email, job } of SAMPLES) {
    const result = await deps.client.classify(info, emailForModel(email));
    const problems: string[] = [];
    if (result.category !== expected) problems.push(`expected ${expected}`);
    let found = '';
    if (job && result.category === expected) {
      const pay = result.recruiter?.pay ?? null;
      const remote = result.recruiter?.remote ?? null;
      found =
        `, ${pay ? `pay up to ${pay.max ?? pay.min} ${pay.currency} per ${pay.period}` : 'no pay'}` +
        (job.remote === undefined ? '' : `, remote ${remote ?? 'unknown'}`);
      if (!pay || pay.max !== job.payMax || pay.currency !== 'USD' || pay.period !== 'year') {
        problems.push(`expected pay up to ${job.payMax} USD per year`);
      }
      if (job.remote !== undefined && remote !== job.remote) {
        problems.push(`expected remote ${job.remote}`);
      }
    }
    if (problems.length === 0) right += 1;
    log(
      `  ${problems.length === 0 ? '✓' : '✗'} “${email.subject}”: ${result.category} ` +
        `(${Math.round(result.confidence * 100)}% sure, ${(result.durationMs / 1000).toFixed(1)}s)` +
        found +
        (problems.length === 0 ? '' : `; ${problems.join('; ')}`),
    );
  }
  if (right < SAMPLES.length) {
    throw new UserError(
      `The model got ${right} of ${SAMPLES.length} made-up emails right. It runs, but may not ` +
        'sort well or read job details well; try a larger model.',
    );
  }

  log('Asking a made-up question about them, as Ask does:');
  const started = Date.now();
  const result = await answerQuestion({
    question: ASK_SAMPLE.question,
    model: deps.client,
    modelInfo: info,
    tools: sampleTools(),
    now: new Date('2026-12-01T12:00:00Z'),
    timeZone: localTimeZone(),
  });
  const searches = result.steps.filter((step) => step.kind === 'search').length;
  const answered =
    result.found &&
    ASK_SAMPLE.answer.test(result.answer) &&
    result.sources.some((source) => source.subject === ASK_SAMPLE.sourceSubject);
  log(
    `  ${answered ? '✓' : '✗'} “${ASK_SAMPLE.question}”: “${result.answer}” ` +
      `(${searches} search(es), ${result.sources.length} source(s), ` +
      `${((Date.now() - started) / 1000).toFixed(1)}s)`,
  );
  if (!answered) {
    throw new UserError(
      'The model sorts mail but couldn’t answer a made-up question from it, so Ask may not work ' +
        'well; try a larger model.',
    );
  }
  log('The local model is ready.');
}

/** The model to check: `--model <name>`, else OLLAMA_MODEL in .env, else the default. */
export function chosenModel(argv: string[]): string {
  const flag = argv.indexOf('--model');
  if (flag === -1) return getOllamaModel();
  const name = argv[flag + 1];
  if (!name) throw new UserError('Give a model name after --model, such as --model qwen3:8b');
  return name;
}

if (isMain(import.meta.url)) {
  runCli(async () => {
    const url = getOllamaUrl();
    await checkModel({
      client: createModelClient({ url }),
      model: chosenModel(process.argv.slice(2)),
      url,
      log: console.log,
      readServerConfig: () =>
        readFile(join(homedir(), '.ollama', 'server.json'), 'utf8').catch(() => null),
    });
  });
}
