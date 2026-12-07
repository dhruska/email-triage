import { http, HttpResponse } from 'msw';
import { FakeOllama } from '../fake-ollama/fake.js';
import { createModelClient } from '../model/ollama.js';
import type { MessageContent } from '../gmail/content.js';
import { google } from './google.js';

/*
 * The fake Ollama, served through the shared MSW server. Tests use `localhost` rather than
 * 127.0.0.1 on purpose: requests to 127.0.0.1 pass through MSW, and a test must never reach a
 * real Ollama running on this Mac.
 */
export const OLLAMA_TEST_URL = 'http://localhost:11434';

/** Answers Ollama's API from a fresh FakeOllama, which the test can adjust. */
export function useFakeOllama(fake = new FakeOllama()) {
  google.use(
    http.all(`${OLLAMA_TEST_URL}/api/*`, async ({ request }) => {
      const path = new URL(request.url).pathname;
      const body = request.method === 'POST' ? await request.json() : undefined;
      const reply = fake.handle(request.method, path, body);
      return reply
        ? HttpResponse.json(reply.body as object, { status: reply.status })
        : HttpResponse.error();
    }),
  );
  return fake;
}

export function testModelClient(timeoutMs?: number) {
  return createModelClient({ url: OLLAMA_TEST_URL, timeoutMs });
}

/** A made-up email, as the reader's content parser returns it. */
export function testEmail(overrides: Partial<MessageContent> = {}): MessageContent {
  return {
    id: 'm1',
    subject: 'Staff PM role at Acme (remote)',
    fromName: 'Pat Recruiter',
    fromAddress: 'pat@acme.example',
    to: 'you@example.com',
    receivedAt: '2026-11-30T11:30:00.000Z',
    messageId: null,
    html: null,
    text: 'Hi! We have a Staff PM opportunity at Acme. Are you open to a chat this week?',
    hasEmbeddedImages: false,
    attachments: [],
    ...overrides,
  };
}
