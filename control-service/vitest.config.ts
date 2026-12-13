import { defineConfig } from 'vitest/config';
import { sharedTestConfig } from '../vitest.shared.mjs';

export default defineConfig({
  test: {
    ...sharedTestConfig,
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'json'],
      reportsDirectory: './coverage',
      include: ['src/**/*.ts'],
      // main.ts is the process entry; no-writes.test.ts runs it in a child process.
      exclude: ['src/**/*.test.ts', 'src/**/index.ts', 'src/main.ts', 'src/__test-helpers/**'],
      thresholds: {
        lines: 90,
      },
    },
  },
});
