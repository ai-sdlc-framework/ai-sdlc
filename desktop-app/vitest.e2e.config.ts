import { defineConfig } from 'vitest/config';

/** The end-to-end checks (AISDLC-1706): a real browser, control service and tmux. */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['e2e/**/*.e2e.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 180_000,
    fileParallelism: false,
  },
});
