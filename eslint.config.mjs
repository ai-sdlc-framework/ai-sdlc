import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import eslintConfigPrettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: [
      'spec/',
      'research/',
      'docs/',
      'community/',
      'contrib/',
      'sdk-go/',
      'sdk-python/',
      '**/dist/',
      // AISDLC-1693: Rust build output of a local desktop app build holds generated .js files.
      'desktop-app/src-tauri/target/',
      '**/.next/',
      'dashboard/next-env.d.ts',
      '**/scripts/',
      '.github/actions/',
      '**/vitest.config.ts',
      // AISDLC-681: plain-ESM shared vitest preset + worker setup (not in any tsconfig).
      'vitest.shared.mjs',
      'vitest.parent-watch.setup.mjs',
      'vitest.git-env.setup.mjs',
      'vitest.hierarchy-env.setup.mjs',
      '.github/workflows/__tests__/',
      '.claude/hooks/',
      'ai-sdlc-plugin/hooks/',
      // AISDLC-743: Claude Code mods compile in the host against its own `claude-code` types (not in any tsconfig).
      'ai-sdlc-plugin/mods/',
      'ai-sdlc-plugin/agents/',
      'ai-sdlc-plugin/commands/',
      'ai-sdlc-plugin/skills/',
      // AISDLC-1915: generated copy of the plugin; its sources are linted as above.
      'codex-plugin/',
      '**/coverage/',
      'pipeline-cli/bin/',
      // AISDLC-575: single-sourced attestation verifier core — plain,
      // dependency-free ESM (not TypeScript, not part of pipeline-cli's
      // tsconfig `include`) so the exact same bytes can be imported by the
      // plugin driver, the repo CI driver, and this package's own CLI
      // without a build step. Mirrors the prior '**/scripts/' ignore that
      // covered this file at its old ai-sdlc-plugin/scripts/ location.
      'pipeline-cli/attestation-core/',
      // AISDLC-1736: plain-ESM Vitest limits, loaded by vitest.shared.mjs before any build.
      'pipeline-cli/shared/',
      // Zero-dep fixture for RFC-0043 UCVG live demo (plain JS, not TypeScript)
      'ucvg-demo/',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            'eslint.config.mjs',
            'commitlint.config.mjs',
            'dashboard/next.config.mjs',
          ],
        },
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // AISDLC-2000: the sandbox container has no init process, so a killed orphan stays a
    // zombie that signal 0 still reaches. Such a test passes locally and fails in CI.
    files: ['pipeline-cli/src/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[arguments.length=2][arguments.1.value=0]:matches([callee.name='kill'], [callee.property.name='kill'])",
          message:
            'Use isRunning from pipeline-cli/src/__test-helpers/is-running.ts: signal 0 still reaches a killed zombie in the sandbox container (no init process).',
        },
      ],
    },
  },
  eslintConfigPrettier,
);
