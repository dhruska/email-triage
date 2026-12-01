import { afterAll, afterEach, beforeAll } from 'vitest';
import { google } from './google.js';

beforeAll(() =>
  google.listen({
    onUnhandledFrame({ frame, defaults }) {
      // Requests to this Mac, such as the sign-in redirect listener, go through untouched.
      const request = (frame.data as { request?: Request }).request;
      if (request && new URL(request.url).hostname === '127.0.0.1') return;
      defaults.error();
    },
  }),
);
afterEach(() => google.resetHandlers());
afterAll(() => google.close());
