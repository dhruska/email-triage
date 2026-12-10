import { Ollama, type Message, type Tool } from 'ollama';
import { UserError } from '../cli.js';
import {
  BadReplyError,
  JSON_SCHEMA,
  parseClassification,
  type Classification,
  parseRecruiterReply,
  RECRUITER_SCHEMA,
  type RecruiterDetails,
} from './classification.js';
import type { EmailForModel } from './email-text.js';
import { isCloudName, isModelName, withTag } from './names.js';
import {
  buildPrompt,
  buildRecruiterPrompt,
  pickExamples,
  type ChatMessage,
  type LearnedExample,
} from './prompt.js';

/*
 * The only code that talks to the local model. Email text goes to Ollama on this Mac and nowhere
 * else: requests to any other address are refused, and so are Ollama's cloud models, which would
 * pass the prompt on to ollama.com. Only the worker uses this; the web app never does.
 */

export type ModelProblem =
  | 'MODEL_OFFLINE'
  | 'MODEL_MISSING'
  | 'MODEL_CLOUD'
  | 'MODEL_UNSUITABLE'
  | 'MODEL_TIMEOUT'
  | 'MODEL_BAD_REPLY'
  | 'MODEL_ERROR';

/** A problem with the local model. Messages never include email text. */
export class ModelError extends UserError {
  override name = 'ModelError';
  constructor(
    message: string,
    public override code: ModelProblem,
  ) {
    super(message, code);
  }
}

/** A model that passed the checks, ready to classify with. */
export interface ModelInfo {
  name: string;
  /** Whether it can think before answering; thinking is turned off when it can. */
  thinking: boolean;
  parameterSize: string | null;
  quantization: string | null;
}

export interface ClassifyResult extends Classification {
  /** How long Ollama took, in milliseconds. */
  durationMs: number;
}

export interface ModelClient {
  /** Confirms the model is downloaded, runs on this Mac and can follow a schema. */
  check(model: string): Promise<ModelInfo>;
  classify(
    model: ModelInfo,
    email: EmailForModel,
    examples?: LearnedExample[],
  ): Promise<ClassifyResult>;
  /** Only the job details of an email the user marked as recruiter outreach. */
  extractRecruiter(model: ModelInfo, email: EmailForModel): Promise<RecruiterDetails>;
  /**
   * One turn of Ask's answer loop. With `tools`, the model may call them; with `format`, it's
   * offered no tools and its reply must match the schema. The model thinks first when it can, but
   * its thinking is dropped: only the reply and tool calls come back.
   */
  askTurn(model: ModelInfo, messages: AskMessage[], options: AskTurnOptions): Promise<AskReply>;
}

/** A message in Ask's conversation with the model, including tool calls and their results. */
export type AskMessage = Message;
export type AskTool = Tool;

export interface AskTurnOptions {
  tools?: AskTool[];
  format?: object;
}

export interface AskReply {
  content: string;
  toolCalls: Array<{ name: string; arguments: Record<string, unknown> }>;
  durationMs: number;
}

/** Ask reads several emails in one conversation, so it needs more room than sorting one. */
const ASK_CONTEXT = 32_768;

export interface ModelClientOptions {
  /** Ollama's address on this Mac, from getOllamaUrl(). */
  url: string;
  /** For tests; requests still go only to `url`. */
  fetch?: typeof fetch;
  /** How long one email may take, including loading the model the first time. */
  timeoutMs?: number;
}

/** Interprets errors from the ollama library and fetch as a ModelError. */
function modelError(error: unknown, url: string, model?: string): ModelError {
  if (error instanceof ModelError) return error;
  if (error instanceof BadReplyError) {
    return new ModelError(`${error.message}, so it was set aside.`, 'MODEL_BAD_REPLY');
  }
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new ModelError('The local model took too long to answer.', 'MODEL_TIMEOUT');
  }
  const status = (error as { status_code?: unknown }).status_code;
  if (typeof status === 'number') {
    if (status === 404 && model) {
      return new ModelError(
        `The model ${model} isn’t downloaded. Download it: ollama pull ${model}`,
        'MODEL_MISSING',
      );
    }
    // Ollama's own error text can quote the request, so only the status is kept.
    return new ModelError(`The local model returned an error (${status}).`, 'MODEL_ERROR');
  }
  return new ModelError(
    `The local model isn’t running: nothing answered at ${url}. Start Ollama, then check it ` +
      'with npm run model:check.',
    'MODEL_OFFLINE',
  );
}

export function createModelClient(options: ModelClientOptions): ModelClient {
  const origin = new URL(options.url).origin;
  const baseFetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 180_000;

  // Every request goes through here: only to Ollama's own address, and never without a time limit.
  const guardedFetch: typeof fetch = (input, init) => {
    const target = new URL(input instanceof Request ? input.url : String(input));
    if (target.origin !== origin) {
      return Promise.reject(new ModelError('Refused a request away from this Mac.', 'MODEL_CLOUD'));
    }
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return baseFetch(input, { ...init, signal });
  };
  const ollama = new Ollama({ host: origin, fetch: guardedFetch });

  /** One chat request, its reply held to `format`. */
  const chat = (model: ModelInfo, messages: ChatMessage[], format: object) =>
    ollama.chat({
      model: model.name,
      messages,
      format,
      stream: false,
      // Thinking makes each email several times slower and isn't needed to sort mail.
      ...(model.thinking ? { think: false } : {}),
      // Stays loaded just past the next sync, so mail arriving together shares one load, then
      // Ollama frees its memory. Mail usually comes one email at a time, minutes apart.
      keep_alive: '1m',
      options: { temperature: 0, num_ctx: 8192 },
    });

  return {
    async check(model) {
      if (!isModelName(model)) {
        throw new ModelError(`“${model}” isn’t a valid Ollama model name.`, 'MODEL_MISSING');
      }
      const cloudHelp =
        'Cloud models send email text to ollama.com, so the app won’t use them. Choose a model ' +
        'that runs on this Mac.';
      if (isCloudName(model))
        throw new ModelError(`${model} is a cloud model. ${cloudHelp}`, 'MODEL_CLOUD');

      let listed;
      try {
        listed = await ollama.list();
      } catch (error) {
        throw modelError(error, origin);
      }
      const wanted = withTag(model);
      const entry = listed.models.find(
        (m) => withTag(m.name) === wanted || withTag(m.model) === wanted,
      );
      if (!entry) {
        throw new ModelError(
          `The model ${model} isn’t downloaded. Download it: ollama pull ${model}`,
          'MODEL_MISSING',
        );
      }
      // The library's types don't include these fields yet; Ollama sets them for cloud models.
      const remote = entry as unknown as { remote_model?: unknown; remote_host?: unknown };
      if (remote.remote_model || remote.remote_host || isCloudName(entry.name)) {
        throw new ModelError(`${model} is a cloud model. ${cloudHelp}`, 'MODEL_CLOUD');
      }

      let capabilities: string[] = [];
      try {
        capabilities = (await ollama.show({ model: entry.name })).capabilities ?? [];
      } catch (error) {
        throw modelError(error, origin, model);
      }
      if (capabilities.length > 0 && !capabilities.includes('completion')) {
        throw new ModelError(
          `${model} can’t write text replies (it may be an embedding model). Choose a chat model.`,
          'MODEL_UNSUITABLE',
        );
      }
      return {
        name: entry.name,
        thinking: capabilities.includes('thinking'),
        parameterSize: entry.details?.parameter_size || null,
        quantization: entry.details?.quantization_level || null,
      };
    },

    async classify(model, email, examples = []) {
      try {
        const response = await chat(
          model,
          buildPrompt(email, pickExamples(examples, email.fromAddress)),
          JSON_SCHEMA,
        );
        const classification = parseClassification(response.message.content);
        return {
          ...classification,
          durationMs: Math.round((response.total_duration ?? 0) / 1e6),
        };
      } catch (error) {
        throw modelError(error, origin, model.name);
      }
    },

    async askTurn(model, messages, options) {
      try {
        const response = await ollama.chat({
          model: model.name,
          messages,
          ...(options.format ? { format: options.format } : { tools: options.tools ?? [] }),
          stream: false,
          // Planning searches is worth the extra time that thinking takes.
          ...(model.thinking ? { think: true } : {}),
          keep_alive: '5m',
          options: { temperature: 0, num_ctx: ASK_CONTEXT },
        });
        return {
          content: response.message.content ?? '',
          toolCalls: (response.message.tool_calls ?? []).map((call) => ({
            name: String(call.function?.name ?? ''),
            arguments:
              call.function?.arguments && typeof call.function.arguments === 'object'
                ? (call.function.arguments as Record<string, unknown>)
                : {},
          })),
          durationMs: Math.round((response.total_duration ?? 0) / 1e6),
        };
      } catch (error) {
        throw modelError(error, origin, model.name);
      }
    },

    async extractRecruiter(model, email) {
      try {
        const response = await chat(model, buildRecruiterPrompt(email), RECRUITER_SCHEMA);
        return parseRecruiterReply(response.message.content);
      } catch (error) {
        throw modelError(error, origin, model.name);
      }
    },
  };
}
