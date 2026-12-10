import type { Category } from '../categories.js';

/*
 * A stand-in for Ollama, for tests, browser tests and `npm run dev:fake-gmail`. It answers the
 * three calls the app makes (/api/tags, /api/show, /api/chat) and sorts made-up mail by keywords,
 * so no real model is needed. For Ask it plays a simple search, read and answer loop, or follows a
 * script a test gives it. Tests can make it go offline, answer badly or list other models.
 */

export interface FakeModel {
  name: string;
  capabilities?: string[];
  /** Set to imitate one of Ollama's cloud models. */
  remote?: boolean;
}

export type FakeOllamaMode = 'ok' | 'offline' | 'bad-reply' | 'error';

export interface FakeReply {
  status: number;
  body: unknown;
}

export interface FakeChatRequest {
  model: string;
  /** The email's subject, as the fake read it from the prompt. */
  subject: string;
  /** Subjects of the learned examples in the prompt. */
  exampleSubjects: string[];
  format: unknown;
  think: unknown;
  keepAlive: unknown;
  options: unknown;
}

export const FAKE_DEFAULT_MODEL = 'qwen3.6:35b';

/** A message in an Ask conversation, as the app sends it. */
export interface FakeAskMessage {
  role: string;
  content: string;
  tool_name?: string;
  tool_calls?: Array<{ function: { name: string; arguments: Record<string, unknown> } }>;
}

/** One reply in an Ask conversation: tool calls, or text (JSON on the last turn). */
export interface FakeAskReply {
  content?: string;
  toolCalls?: Array<{ name: string; arguments: Record<string, unknown> }>;
}

/** A turn of an Ask conversation the fake received. */
export interface FakeAskTurn {
  messages: FakeAskMessage[];
  /** The names of the tools offered; empty on the last turn. */
  tools: string[];
  format: unknown;
  think: unknown;
  options: unknown;
}

const STOP_WORDS = new Set(
  (
    'a an and are as at be did do does for from had has have how i in is it me my of on or our ' +
    'the their them this to us was we were what when where which who why will with you your ' +
    'about any ever get got last much many tell'
  ).split(' '),
);

/** A few key words from a question, as a model might search for them. */
export function keyWords(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
    .slice(0, 3)
    .join(' ');
}

/** The ids (e1, e2…) listed in a tool result. */
const idsIn = (text: string) => [...text.matchAll(/^(e\d+) \|/gm)].map((m) => m[1]!);

/**
 * The fake's own Ask loop: search for the question's key words, read the first two results, then
 * answer from the first email read. Good enough to try the Ask tab with made-up mail.
 */
export function defaultAskReply(messages: FakeAskMessage[], final: boolean): FakeAskReply {
  const question = messages.find((m) => m.role === 'user')?.content ?? '';
  const results = messages.filter((m) => m.role === 'tool');
  const last = results.at(-1);
  const readText = results
    .filter((m) => m.tool_name === 'read_emails')
    .map((m) => m.content)
    .join('\n');
  const readIds = [...readText.matchAll(/<email id="(e\d+)">/g)].map((m) => m[1]!);
  const firstBody = /<email id="e\d+">\n(?:[^\n]*\n){3}\n([^\n]+)/.exec(readText)?.[1]?.trim();
  const answer = (found: boolean) => ({
    answer:
      found && firstBody ? `From your mail: ${firstBody}` : 'I couldn’t find that in your mail.',
    found: found && Boolean(firstBody),
    sources: found ? readIds.slice(0, 2) : [],
  });

  if (final) return { content: JSON.stringify(answer(readIds.length > 0)) };
  if (!last)
    return { toolCalls: [{ name: 'search_mail', arguments: { query: keyWords(question) } }] };
  if (last.tool_name === 'search_mail') {
    const ids = idsIn(last.content).slice(0, 2);
    if (ids.length === 0) return { toolCalls: [{ name: 'answer', arguments: answer(false) }] };
    return { toolCalls: [{ name: 'read_emails', arguments: { ids } }] };
  }
  return { toolCalls: [{ name: 'answer', arguments: answer(readIds.length > 0) }] };
}

interface Guess {
  category: Category;
  confidence: number;
  priority?: boolean;
  amount?: { value: number; currency: string } | null;
  deadline?: string | null;
}

/** Job details from made-up recruiter mail, roughly what a real model would pull out. */
export function guessRecruiter(subject: string, body: string) {
  const text = `${subject}\n${body}`;
  // "$180k–$220k" or "$180,000 - $220,000"
  const range = /\$(\d[\d,]*)(k?)\s*[–-]\s*\$?(\d[\d,]*)(k?)/i.exec(text);
  const amount = (digits: string, k: string) => Number(digits.replace(/,/g, '')) * (k ? 1000 : 1);
  // "up to $150k" or "up to $150,000"
  const upTo = /\bup to \$(\d[\d,]*)(k?)/i.exec(text);
  return {
    company: 'Acme',
    role:
      /\b(?:Staff|Senior|Principal)?\s*(?:Product Manager|PM|Engineer)\b/.exec(text)?.[0].trim() ??
      null,
    level: /\b(Staff|Senior|Principal)\b/.exec(text)?.[1] ?? null,
    pay: range
      ? {
          min: amount(range[1]!, range[2]!),
          max: amount(range[3]!, range[4]!),
          currency: 'USD',
          period: 'year',
        }
      : upTo
        ? { min: null, max: amount(upTo[1]!, upTo[2]!), currency: 'USD', period: 'year' }
        : null,
    location: /\bin (Seattle|New York|Austin|London)\b/.exec(text)?.[1] ?? null,
    remote: /\bremote\b/i.test(text) ? true : /\b(hybrid|on-?site)\b/i.test(text) ? false : null,
  };
}

/** Keyword sorting, roughly what a real model would decide for the made-up seed mail. */
export function guessCategory(subject: string, body: string): Guess {
  const text = `${subject}\n${body}`;
  const dollars = /\$(\d+(?:\.\d{2})?)/.exec(text);
  const amount = dollars ? { value: Number(dollars[1]), currency: 'USD' } : null;
  const deadline = /\b(?:by|due|before) (\d{4}-\d{2}-\d{2})\b/i.exec(text)?.[1] ?? null;
  if (/\b(lottery|wire transfer|claim your prize)\b/i.test(text)) {
    return { category: 'spam', confidence: 0.93 };
  }
  if (/\b(role|opportunity|recruit(er|ing)?|position|hiring)\b/i.test(text)) {
    return { category: 'recruiter', confidence: 0.92 };
  }
  if (/\b(verification code|sign-in|password)\b/i.test(text)) {
    return { category: 'security', confidence: 0.95 };
  }
  if (/\b(receipt|you paid|payment received)\b/i.test(text)) {
    return { category: 'receipts', confidence: 0.9, amount };
  }
  if (/\b(statement|bill|amount due)\b/i.test(text)) {
    return { category: 'bills', confidence: 0.9, amount, deadline };
  }
  if (/\b(shipped|delivered|tracking)\b/i.test(text)) {
    return { category: 'orders', confidence: 0.9 };
  }
  if (/\b(pickup|field trip|permission slip|dinner|lunch|can you|are you free)\b/i.test(text)) {
    return {
      category: 'needs_you',
      confidence: 0.88,
      priority: /\?/.test(subject) || deadline !== null,
      deadline,
    };
  }
  if (/\b(newsletter|sale|% off|weekly|digest)\b/i.test(text)) {
    return { category: 'newsletters', confidence: 0.85 };
  }
  // Anything else: a low-confidence guess, which the app leaves Unsorted.
  return { category: 'fyi', confidence: 0.45 };
}

/** Reads the subject and body back out of the prompt the app built. */
function readPrompt(messages: Array<{ role: string; content: string }>) {
  const user = messages.find((m) => m.role === 'user')?.content ?? '';
  const email = /<email>\n([\s\S]*)\n<\/email>/.exec(user)?.[1] ?? '';
  const subject = /^Subject: (.*)$/m.exec(email)?.[1] ?? '';
  const body = email.split('\n\n').slice(1).join('\n\n');
  return { subject, body };
}

export class FakeOllama {
  models: FakeModel[] = [];
  mode: FakeOllamaMode = 'ok';
  /** Chat requests received, with just the subject of each email. */
  chats: FakeChatRequest[] = [];
  /** Overrides the keyword guess for subjects containing a key. */
  answers = new Map<string, Guess>();
  /** Overrides some of the job details for subjects containing a key. */
  recruiterDetails = new Map<string, Partial<ReturnType<typeof guessRecruiter>>>();
  /** Ask turns received. */
  askTurns: FakeAskTurn[] = [];
  /**
   * Replies for Ask turns, used in order; once they run out, the fake's own loop takes over. A
   * function is called with the conversation so far.
   */
  askScript: Array<FakeAskReply | ((turn: FakeAskTurn) => FakeAskReply)> = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.models = [{ name: FAKE_DEFAULT_MODEL, capabilities: ['completion', 'thinking'] }];
    this.mode = 'ok';
    this.chats = [];
    this.answers.clear();
    this.recruiterDetails.clear();
    this.askTurns = [];
    this.askScript = [];
  }

  /** Answers one turn of an Ask conversation. */
  private askReply(request: Record<string, unknown>): FakeReply {
    const turn: FakeAskTurn = {
      messages: (request.messages ?? []) as FakeAskMessage[],
      tools: ((request.tools ?? []) as Array<{ function: { name: string } }>).map(
        (t) => t.function.name,
      ),
      format: request.format,
      think: request.think,
      options: request.options,
    };
    this.askTurns.push(turn);
    const scripted = this.askScript.shift();
    const reply = scripted
      ? typeof scripted === 'function'
        ? scripted(turn)
        : scripted
      : defaultAskReply(turn.messages, turn.tools.length === 0);
    return {
      status: 200,
      body: {
        model: request.model,
        created_at: '2026-12-01T00:00:00Z',
        message: {
          role: 'assistant',
          content: reply.content ?? '',
          ...(reply.toolCalls && {
            tool_calls: reply.toolCalls.map((call) => ({
              function: { name: call.name, arguments: call.arguments },
            })),
          }),
        },
        done: true,
        done_reason: 'stop',
        total_duration: 2_000_000_000,
      },
    };
  }

  private find(name: string) {
    const tagged = (n: string) => (n.includes(':') ? n : `${n}:latest`);
    return this.models.find((m) => tagged(m.name) === tagged(name));
  }

  /** Answers one request. Returns null for 'offline', meaning the connection should fail. */
  handle(method: string, path: string, body: unknown): FakeReply | null {
    if (this.mode === 'offline') return null;
    if (this.mode === 'error') return { status: 500, body: { error: 'fake failure' } };
    const request = (body ?? {}) as Record<string, unknown>;

    if (method === 'GET' && path === '/api/version') {
      return { status: 200, body: { version: '0.0.0-fake' } };
    }

    if (method === 'GET' && path === '/api/tags') {
      return {
        status: 200,
        body: {
          models: this.models.map((m) => ({
            name: m.name,
            model: m.name,
            modified_at: '2026-11-01T00:00:00Z',
            size: m.remote ? 0 : 23_000_000_000,
            digest: 'fake',
            details: {
              format: 'gguf',
              family: 'fake',
              families: ['fake'],
              parameter_size: '35B',
              quantization_level: 'Q4_K_M',
            },
            ...(m.remote ? { remote_model: m.name, remote_host: 'https://ollama.com:443' } : {}),
          })),
        },
      };
    }

    if (method === 'POST' && path === '/api/show') {
      const model = this.find(String(request.model ?? ''));
      if (!model)
        return { status: 404, body: { error: `model '${String(request.model)}' not found` } };
      return {
        status: 200,
        body: { capabilities: model.capabilities ?? ['completion'], details: {}, model_info: {} },
      };
    }

    if (method === 'POST' && path === '/api/chat') {
      const model = this.find(String(request.model ?? ''));
      if (!model)
        return { status: 404, body: { error: `model '${String(request.model)}' not found` } };
      // Ask offers tools, or on its last turn asks for an answer in a schema with one.
      const schema = request.format as { properties?: Record<string, unknown> } | undefined;
      if (request.tools !== undefined || schema?.properties?.answer) {
        if (this.mode === 'bad-reply') {
          return {
            status: 200,
            body: { message: { role: 'assistant', content: 'Hmm.' }, done: true },
          };
        }
        return this.askReply(request);
      }
      const { subject, body: text } = readPrompt(
        (request.messages ?? []) as Array<{ role: string; content: string }>,
      );
      const system =
        ((request.messages ?? []) as Array<{ role: string; content: string }>).find(
          (m) => m.role === 'system',
        )?.content ?? '';
      this.chats.push({
        model: String(request.model),
        subject,
        exampleSubjects: [...system.matchAll(/\| Subject: (.*?) \| Preview:/g)].map((m) => m[1]!),
        format: request.format,
        think: request.think,
        keepAlive: request.keep_alive,
        options: request.options,
      });
      const override = [...this.answers].find(([key]) => subject.includes(key))?.[1];
      const guess = override ?? guessCategory(subject, text);
      const job = {
        ...guessRecruiter(subject, text),
        ...[...this.recruiterDetails].find(([key]) => subject.includes(key))?.[1],
      };
      // The details-only request (extractRecruiter) asks for a schema with no category.
      const detailsOnly = !(
        (request.format as { properties?: Record<string, unknown> } | undefined)?.properties ?? {}
      ).category;
      const reply =
        this.mode === 'bad-reply'
          ? 'Sure! Here is the category: recruiter'
          : detailsOnly
            ? JSON.stringify(job)
            : JSON.stringify({
                category: guess.category,
                confidence: guess.confidence,
                summary: subject ? `About: ${subject}` : 'An email with no subject.',
                flags: {
                  priority: guess.priority ?? false,
                  deadline: guess.deadline ?? null,
                  amount: guess.amount ?? null,
                },
                recruiter: guess.category === 'recruiter' ? job : null,
              });
      return {
        status: 200,
        body: {
          model: request.model,
          created_at: '2026-12-01T00:00:00Z',
          message: { role: 'assistant', content: reply },
          done: true,
          done_reason: 'stop',
          total_duration: 1_250_000_000,
          prompt_eval_count: 900,
          eval_count: 80,
        },
      };
    }

    return { status: 404, body: { error: 'not found' } };
  }
}
