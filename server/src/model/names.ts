/** Ollama model names, such as qwen3.6:35b. Kept apart from the client so the web app can use it. */

const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._\-/:]{0,99}$/;

/** True for names that are valid Ollama model names. */
export const isModelName = (name: string) => MODEL_NAME.test(name);

/** Ollama treats a name without a tag as `:latest`. */
export const withTag = (name: string) =>
  name.split('/').pop()!.includes(':') ? name : `${name}:latest`;

/** Ollama's cloud models end in :cloud or -cloud, and send prompts to ollama.com. */
export const isCloudName = (name: string) => /[:-]cloud$/i.test(name);
