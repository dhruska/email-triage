import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { google } from '../test/google.js';
import { OLLAMA_TEST_URL, testEmail, testModelClient, useFakeOllama } from '../test/ollama.js';
import { JSON_SCHEMA } from './classification.js';
import { emailForModel } from './email-text.js';
import { createModelClient, ModelError } from './ollama.js';

const problem = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ModelError);
  return error as ModelError;
};

describe('check', () => {
  it('accepts a downloaded local model and notes that it can think', async () => {
    useFakeOllama();
    expect(await testModelClient().check('qwen3.6:35b')).toEqual({
      name: 'qwen3.6:35b',
      thinking: true,
      parameterSize: '35B',
      quantization: 'Q4_K_M',
    });
  });

  it('treats a name without a tag as :latest, as Ollama does', async () => {
    const fake = useFakeOllama();
    fake.models = [{ name: 'acme-model:latest' }];
    expect((await testModelClient().check('acme-model')).name).toBe('acme-model:latest');
  });

  it('says how to download a model that isn’t there', async () => {
    useFakeOllama();
    const error = await problem(testModelClient().check('qwen3:8b'));
    expect(error.code).toBe('MODEL_MISSING');
    expect(error.message).toMatch(/ollama pull qwen3:8b/);
  });

  it('refuses cloud models by name without asking Ollama', async () => {
    const fake = useFakeOllama();
    for (const name of ['gpt-oss:120b-cloud', 'gemma4:cloud']) {
      const error = await problem(testModelClient().check(name));
      expect(error.code).toBe('MODEL_CLOUD');
      expect(error.message).toMatch(/send email text to ollama\.com/);
    }
    expect(fake.chats).toEqual([]);
  });

  it('refuses a model Ollama lists as remote, whatever its name', async () => {
    const fake = useFakeOllama();
    fake.models = [{ name: 'acme-large:70b', remote: true }];
    expect((await problem(testModelClient().check('acme-large:70b'))).code).toBe('MODEL_CLOUD');
  });

  it('refuses a model that can’t write replies', async () => {
    const fake = useFakeOllama();
    fake.models = [{ name: 'acme-embed:latest', capabilities: ['embedding'] }];
    expect((await problem(testModelClient().check('acme-embed'))).code).toBe('MODEL_UNSUITABLE');
  });

  it('refuses a name that isn’t a model name', async () => {
    useFakeOllama();
    expect((await problem(testModelClient().check('../../etc'))).code).toBe('MODEL_MISSING');
  });

  it('says plainly when Ollama isn’t running', async () => {
    const fake = useFakeOllama();
    fake.mode = 'offline';
    const error = await problem(testModelClient().check('qwen3.6:35b'));
    expect(error.code).toBe('MODEL_OFFLINE');
    expect(error.message).toMatch(/isn’t running.*npm run model:check/);
  });
});

describe('classify', () => {
  it('sends the email with the schema, no thinking and a fixed temperature', async () => {
    const fake = useFakeOllama();
    const client = testModelClient();
    const model = await client.check('qwen3.6:35b');

    const result = await client.classify(model, emailForModel(testEmail()));

    expect(result).toMatchObject({
      category: 'recruiter',
      confidence: 0.92,
      summary: 'About: Staff PM role at Acme (remote)',
      recruiter: { company: 'Acme', remote: true },
      durationMs: 1250,
    });
    expect(fake.chats).toEqual([
      {
        model: 'qwen3.6:35b',
        subject: 'Staff PM role at Acme (remote)',
        exampleSubjects: [],
        format: JSON_SCHEMA,
        think: false,
        keepAlive: '1m',
        options: { temperature: 0, num_ctx: 8192 },
      },
    ]);
  });

  it('leaves thinking alone for models that can’t think', async () => {
    const fake = useFakeOllama();
    fake.models = [{ name: 'small:latest', capabilities: ['completion'] }];
    const client = testModelClient();
    await client.classify(await client.check('small'), emailForModel(testEmail()));
    expect(fake.chats[0]!.think).toBeUndefined();
  });

  it('fails on a reply that doesn’t fit the schema, without quoting it', async () => {
    const fake = useFakeOllama();
    const client = testModelClient();
    const model = await client.check('qwen3.6:35b');
    fake.mode = 'bad-reply';
    const error = await problem(client.classify(model, emailForModel(testEmail())));
    expect(error.code).toBe('MODEL_BAD_REPLY');
    expect(error.message).not.toMatch(/Sure!/);
  });

  it('reports Ollama’s errors by status only, since they can quote the request', async () => {
    const client = testModelClient();
    google.use(
      http.post(`${OLLAMA_TEST_URL}/api/chat`, () =>
        HttpResponse.json(
          { error: 'failed on: Hi! We have a Staff PM opportunity' },
          { status: 500 },
        ),
      ),
    );
    const model = { name: 'qwen3.6:35b', thinking: false, parameterSize: null, quantization: null };
    const error = await problem(client.classify(model, emailForModel(testEmail())));
    expect(error.code).toBe('MODEL_ERROR');
    expect(error.message).toBe('The local model returned an error (500).');
  });

  it('gives up on a model that takes too long', async () => {
    google.use(
      http.post(`${OLLAMA_TEST_URL}/api/chat`, async () => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        return HttpResponse.json({});
      }),
    );
    const model = { name: 'qwen3.6:35b', thinking: false, parameterSize: null, quantization: null };
    const error = await problem(testModelClient(50).classify(model, emailForModel(testEmail())));
    expect(error.code).toBe('MODEL_TIMEOUT');
  });

  it('sends requests only to Ollama’s own address', async () => {
    const seen: string[] = [];
    const client = createModelClient({
      url: OLLAMA_TEST_URL,
      fetch: (input) => {
        seen.push(String(input));
        return Promise.resolve(HttpResponse.json({ models: [] }));
      },
    });
    await problem(client.check('qwen3.6:35b'));
    expect(seen).toEqual([`${OLLAMA_TEST_URL}/api/tags`]);
  });
});
