import { afterEach, describe, expect, it } from 'vitest';
import { getFakeGmailUrl, getOllamaModel, getOllamaUrl } from './env.js';

const ollamaUrl = process.env.OLLAMA_URL;
const ollamaModel = process.env.OLLAMA_MODEL;

afterEach(() => {
  delete process.env.FAKE_GMAIL_URL;
  if (ollamaUrl === undefined) delete process.env.OLLAMA_URL;
  else process.env.OLLAMA_URL = ollamaUrl;
  if (ollamaModel === undefined) delete process.env.OLLAMA_MODEL;
  else process.env.OLLAMA_MODEL = ollamaModel;
});

describe('getOllamaModel', () => {
  it('uses the default model unless OLLAMA_MODEL names another', () => {
    delete process.env.OLLAMA_MODEL;
    expect(getOllamaModel()).toBe('qwen3.6:35b');
    process.env.OLLAMA_MODEL = '  ';
    expect(getOllamaModel()).toBe('qwen3.6:35b');
    process.env.OLLAMA_MODEL = ' qwen3:8b ';
    expect(getOllamaModel()).toBe('qwen3:8b');
  });
});

describe('getFakeGmailUrl', () => {
  it('is off unless set', () => {
    expect(getFakeGmailUrl()).toBeUndefined();
  });

  it('accepts only an address on this machine', () => {
    process.env.FAKE_GMAIL_URL = 'http://127.0.0.1:4741';
    expect(getFakeGmailUrl()).toBe('http://127.0.0.1:4741/');
    process.env.FAKE_GMAIL_URL = 'https://gmail.example.com/';
    expect(() => getFakeGmailUrl()).toThrow(/must point at this machine/);
  });
});

describe('getOllamaUrl', () => {
  it('defaults to Ollama on this machine', () => {
    delete process.env.OLLAMA_URL;
    expect(getOllamaUrl()).toBe('http://127.0.0.1:11434');
  });

  it.each(['http://127.0.0.1:11500/', 'http://localhost:11434', 'http://[::1]:11434'])(
    'accepts %s, on this machine',
    (url) => {
      process.env.OLLAMA_URL = url;
      expect(() => getOllamaUrl()).not.toThrow();
    },
  );

  it.each([
    'https://ollama.com',
    'http://mac-mini.example.ts.net:11434',
    'http://192.168.1.20:11434',
    'http://0.0.0.0:11434',
    'file:///tmp/ollama',
    'not a url',
  ])('refuses %s, so email text never leaves this Mac', (url) => {
    process.env.OLLAMA_URL = url;
    expect(() => getOllamaUrl()).toThrow(/OLLAMA_URL/);
  });
});
