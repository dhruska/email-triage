import { UserError } from '../cli.js';
import type { Db } from '../db/client.js';
import { RECONNECT_CODES, type LazyGmail } from '../gmail/connection.js';
import { emailForModel } from '../model/email-text.js';
import { withTag } from '../model/names.js';
import { ModelError, type ModelClient, type ModelInfo } from '../model/ollama.js';
import { loadSortSettings, updateSyncState } from '../sync/store.js';
import {
  loadExamples,
  nextRecruiterDetails,
  nextToClassify,
  queueRecruiterDetails,
  recordClassifyFailure,
  recruiterDetailsFailed,
  saveClassification,
  saveRecruiterDetails,
  skipClassifying,
} from './store.js';

/*
 * Sorts waiting mail with the local model, one email at a time: fetch the body from Gmail, turn it
 * into short plain text, ask the model, save its answer, and let the body go. Nothing of the body
 * is stored or logged. Problems with the model are recorded for the app to show.
 */

/** Problems that apply to one email; the queue moves on. Anything else stops it until next time. */
const PER_EMAIL_PROBLEMS = new Set(['MODEL_BAD_REPLY', 'MODEL_TIMEOUT']);

export interface ClassifierOptions {
  gmail: LazyGmail;
  model: ModelClient;
  /** The Ollama model to use, from OLLAMA_MODEL in .env. */
  modelName: string;
  now?: () => Date;
  log?: (text: string) => void;
  /** Tries per email before giving up on it. */
  maxAttempts?: number;
}

export interface DrainResult {
  sorted: number;
  /** Recruiter emails whose job details were read. */
  detailed?: number;
  /** Why it stopped early, such as MODEL_OFFLINE, or undefined when the queue emptied. */
  stoppedBy?: string;
}

export function createClassifier(db: Db, options: ClassifierOptions) {
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => {});
  const maxAttempts = options.maxAttempts ?? 3;
  let ready: ModelInfo | undefined;
  let problemShown = false;

  async function recordProblem(error: ModelError) {
    ready = undefined;
    problemShown = true;
    await updateSyncState(db, {
      modelProblemCode: error.code,
      modelProblemMessage: error.message,
      modelProblemAt: now(),
      modelReady: null,
    });
    log(`The local model isn’t available (${error.code}).`);
  }

  /** Checks the model, unless it's already been checked and found ready. */
  async function ensureModel(): Promise<ModelInfo | null> {
    const model = options.modelName;
    if (ready && withTag(ready.name) === withTag(model)) return ready;
    try {
      ready = await options.model.check(model);
    } catch (error) {
      if (error instanceof ModelError) {
        await recordProblem(error);
        return null;
      }
      throw error;
    }
    await updateSyncState(db, {
      modelReady: ready.name,
      modelCheckedAt: now(),
      modelProblemCode: null,
      modelProblemMessage: null,
      modelProblemAt: null,
    });
    problemShown = false;
    log(`Sorting with ${ready.name}`);
    return ready;
  }

  return {
    /** Checks the model now, so Settings and the status strip are current even with no new mail. */
    async checkModel(): Promise<boolean> {
      ready = undefined;
      return (await ensureModel()) !== null;
    },

    /** Sorts waiting mail until none is left, a problem stops it, or `shouldStop` says so. */
    async drain(shouldStop: () => boolean = () => false): Promise<DrainResult> {
      await queueRecruiterDetails(db);
      if ((await nextToClassify(db)) === null && (await nextRecruiterDetails(db)) === null) {
        return { sorted: 0 };
      }
      const model = await ensureModel();
      if (!model) return { sorted: 0, stoppedBy: 'MODEL' };

      const [sort, examples] = await Promise.all([loadSortSettings(db), loadExamples(db)]);
      let sorted = 0;
      const started = Date.now();

      while (!shouldStop()) {
        const id = await nextToClassify(db);
        if (id === null) break;

        let content;
        try {
          content = await (await options.gmail.get()).messageContent(id);
        } catch (error) {
          // Gmail problems are the sync loop's to report; try again next time.
          if (error instanceof UserError && error.code && RECONNECT_CODES.has(error.code)) {
            options.gmail.reset();
          }
          const code = error instanceof UserError ? (error.code ?? 'GMAIL') : 'GMAIL';
          log(`Paused sorting: couldn’t fetch from Gmail (${code})`);
          return { sorted, stoppedBy: code };
        }
        if (!content) {
          await skipClassifying(db, id);
          continue;
        }

        try {
          const result = await options.model.classify(model, emailForModel(content), examples);
          await saveClassification(db, id, result, model.name, sort, now());
          sorted += 1;
          if (problemShown) {
            await updateSyncState(db, {
              modelProblemCode: null,
              modelProblemMessage: null,
              modelProblemAt: null,
            });
            problemShown = false;
          }
        } catch (error) {
          if (error instanceof ModelError && !PER_EMAIL_PROBLEMS.has(error.code)) {
            await recordProblem(error);
            return { sorted, stoppedBy: error.code };
          }
          const code = error instanceof ModelError ? error.code : 'UNEXPECTED';
          await recordClassifyFailure(db, id, maxAttempts);
          // The message ID is Gmail's opaque ID; no email text goes in the log.
          log(
            `Couldn’t sort one email (${code}); it will be tried again up to ${maxAttempts} times`,
          );
        }
      }

      if (sorted > 0) {
        const seconds = (Date.now() - started) / 1000;
        log(`Sorted ${sorted} email(s) with the local model in ${seconds.toFixed(0)}s`);
      }

      // Then job details for mail sorted as Recruiter by hand or by a sender rule.
      await queueRecruiterDetails(db);
      let detailed = 0;
      while (!shouldStop()) {
        const id = await nextRecruiterDetails(db);
        if (id === null) break;
        let content;
        try {
          content = await (await options.gmail.get()).messageContent(id);
        } catch (error) {
          if (error instanceof UserError && error.code && RECONNECT_CODES.has(error.code)) {
            options.gmail.reset();
          }
          const code = error instanceof UserError ? (error.code ?? 'GMAIL') : 'GMAIL';
          log(`Paused reading job details: couldn’t fetch from Gmail (${code})`);
          return { sorted, detailed, stoppedBy: code };
        }
        if (!content) {
          await recruiterDetailsFailed(db, id);
          continue;
        }
        try {
          await saveRecruiterDetails(
            db,
            id,
            await options.model.extractRecruiter(model, emailForModel(content)),
          );
          detailed += 1;
        } catch (error) {
          if (error instanceof ModelError && !PER_EMAIL_PROBLEMS.has(error.code)) {
            await recordProblem(error);
            return { sorted, detailed, stoppedBy: error.code };
          }
          await recruiterDetailsFailed(db, id);
          log(
            `Couldn’t read the job details of one email (${error instanceof ModelError ? error.code : 'UNEXPECTED'})`,
          );
        }
      }
      if (detailed > 0) log(`Read the job details of ${detailed} recruiter email(s)`);
      return { sorted, detailed };
    },
  };
}

export type Classifier = ReturnType<typeof createClassifier>;
