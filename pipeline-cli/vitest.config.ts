import { defineConfig } from 'vitest/config';
import { sharedTestConfig } from '../vitest.shared.mjs';

export default defineConfig({
  test: {
    ...sharedTestConfig,
    // AISDLC-1698: a hierarchy tick starts a detached `cli-usage ingest` when the test injects
    // none. It outlives the test, reads the operator's real session files, and on macOS can
    // spin for minutes in its deleted temp cwd. Tests of the launcher and of ingest pass or
    // stub their own env.
    env: { AI_SDLC_USAGE_INGEST: 'off' },
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // Keep *.flaky.test.ts excluded from the default run — loop.filters.flaky.test.ts
    // documents an unresolved 6s CPU-load flake (AISDLC-368). Re-introducing it would
    // re-create the Coverage hang this PR is fixing. The flaky-tests.yml nightly
    // workflow runs them on a schedule via the `**/*.flaky.test.ts` positional glob.
    exclude: ['node_modules/**', 'dist/**', '**/*.flaky.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'json'],
      reportsDirectory: './coverage',
      include: ['src/**/*.ts', 'src/**/*.tsx', 'shared/**/*.mjs'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.test.tsx',
        'src/**/index.ts',
        'src/__test-helpers/**',
      ],
      thresholds: {
        lines: 90,
        functions: 80,
      },
    },
  },
});
