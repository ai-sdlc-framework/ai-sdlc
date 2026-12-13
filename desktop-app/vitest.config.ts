import { defineConfig } from 'vitest/config';
import { sharedTestConfig } from '../vitest.shared.mjs';

export default defineConfig({
  test: {
    ...sharedTestConfig,
    environment: 'jsdom',
    // CSS Modules keep readable class names so a test can see which style a component applies.
    css: { include: [/\.module\.css$/], modules: { classNameStrategy: 'non-scoped' } },
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'json'],
      reportsDirectory: './coverage',
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      exclude: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/__test-helpers/**'],
      thresholds: {
        lines: 90,
      },
    },
  },
});
