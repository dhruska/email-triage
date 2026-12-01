import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Every test file shares one fake Google, which fails any request it isn't set up for.
    setupFiles: ['src/test/setup.ts'],
    // API test files share one database and clear it before each test.
    fileParallelism: false,
  },
});
