import { UserError } from '../cli.js';
import type { Db } from '../db/client.js';
import { RECONNECT_CODES, type LazyGmail } from '../gmail/connection.js';
import { emailForModel } from '../model/email-text.js';
import type { ModelClient } from '../model/ollama.js';
import { answerQuestion, type AskOptions } from './agent.js';
import { lookupStoredMail } from './lookup.js';
import { claimNextQuestion, saveAnswer, saveFailure, saveSteps } from './store.js';

/*
 * Answers queued questions in the worker, one at a time. Logs counts and problems only, never the
 * question, the answer or any email text.
 */

export interface AskerOptions {
  gmail: LazyGmail;
  model: ModelClient;
  /** The Ollama model to use, from OLLAMA_MODEL in .env. */
  modelName: string;
  timeZone: string;
  now?: () => Date;
  log?: (text: string) => void;
  /** For tests. */
  limits?: AskOptions['limits'];
  clock?: AskOptions['clock'];
}

const SOMETHING_WRONG = 'Something went wrong while answering. Try asking again.';

export function createAsker(db: Db, options: AskerOptions) {
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => {});

  /** Answers the oldest waiting question. Returns false when none is waiting. */
  async function answerNext(): Promise<boolean> {
    const question = await claimNextQuestion(db, now());
    if (!question) return false;
    const started = Date.now();
    try {
      const modelInfo = await options.model.check(options.modelName);
      const gmail = await options.gmail.get();
      const result = await answerQuestion({
        question: question.question,
        model: options.model,
        modelInfo,
        now: now(),
        timeZone: options.timeZone,
        limits: options.limits,
        clock: options.clock,
        tools: {
          search: (query) => gmail.search(query),
          read: async (id) => {
            const content = await gmail.messageContent(id);
            return content ? emailForModel(content) : null;
          },
          lookup: (filters) => lookupStoredMail(db, filters, options.timeZone),
        },
        onStep: (steps) => saveSteps(db, question.id, steps),
      });
      await saveAnswer(db, question.id, result, now());
      const searches = result.steps.filter((s) => s.kind === 'search').length;
      log(
        `Answered a question in ${Math.round((Date.now() - started) / 1000)}s ` +
          `(${searches} search(es), ${result.sources.length} source(s)` +
          `${result.limited ? ', stopped at a limit' : ''})`,
      );
    } catch (error) {
      if (error instanceof UserError) {
        if (error.code && RECONNECT_CODES.has(error.code)) options.gmail.reset();
        // These messages are the app's own plain sentences, never email text.
        await saveFailure(db, question.id, error.message, now());
        log(`Couldn’t answer a question (${error.code ?? error.name})`);
      } else {
        await saveFailure(db, question.id, SOMETHING_WRONG, now());
        log(`Couldn’t answer a question (${error instanceof Error ? error.name : 'error'})`);
      }
    }
    return true;
  }

  return { answerNext };
}
