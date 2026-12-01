import { defineConfig, devices } from '@playwright/test';
import { config as loadEnv } from 'dotenv';

loadEnv({ quiet: true });

// Separate ports and the test database keep browser tests away from a running dev server and its
// data. Gmail and Ollama are fakes, with made-up mail; tests never contact Google or a real model.
export const API_PORT = '4940';
export const FAKE_GMAIL_PORT = '4941';
export const FAKE_OLLAMA_PORT = '4942';
const WEB_PORT = '5373';
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL is required');

export default defineConfig({
  testDir: './e2e',
  // Tests share one database and one fake Gmail, and reset both before each test.
  workers: 1,
  // Signs in once with the test password; every test starts with that session.
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    storageState: 'e2e/.auth/signed-in.json',
    reducedMotion: 'reduce',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: '**/phone/**' },
    {
      // A typical phone screen, with touch.
      name: 'phone',
      testMatch: '**/phone/**/*.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: [
    {
      command: 'npm run fake-gmail -w server',
      url: `http://127.0.0.1:${FAKE_GMAIL_PORT}/health`,
      env: { FAKE_GMAIL_PORT },
    },
    {
      command: 'npm run fake-ollama -w server',
      url: `http://127.0.0.1:${FAKE_OLLAMA_PORT}/health`,
      env: { FAKE_OLLAMA_PORT },
    },
    {
      command: 'npm run start:test -w server',
      url: `http://localhost:${API_PORT}/api/hello`,
      env: {
        API_PORT,
        DATABASE_URL: testDatabaseUrl,
        FAKE_GMAIL_URL: `http://127.0.0.1:${FAKE_GMAIL_PORT}/`,
      },
    },
    {
      command: `npm run dev -w client -- --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      env: { API_PORT },
    },
  ],
});
