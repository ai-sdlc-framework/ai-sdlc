import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { CLAUDE_SONNET_MODEL_ID } from '@ai-sdlc/reference';
import {
  buildPrompt,
  parseTokenUsage,
  ClaudeCodeRunner,
  GitHubActionsRunner,
} from './claude-code.js';
import type { AgentContext } from './types.js';

/* ------------------------------------------------------------------ */
/*  Mocks                                                              */
/* ------------------------------------------------------------------ */

vi.mock('node:child_process', () => {
  return {
    spawn: vi.fn(),
    execFile: vi.fn(),
  };
});

import { spawn, execFile } from 'node:child_process';

const spawnMock = vi.mocked(spawn);
const execFileMock = vi.mocked(execFile);

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function makeCtx(overrides?: Partial<AgentContext>): AgentContext {
  return {
    issueId: '42',
    issueNumber: 42,
    issueTitle: 'Fix the widget',
    issueBody: 'The widget is broken.',
    workDir: '/tmp/repo',
    branch: 'ai-sdlc/issue-42',
    constraints: {
      maxFilesPerChange: 10,
      requireTests: true,
      blockedPaths: ['.github/workflows/**'],
    },
    ...overrides,
  };
}

function makeFakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    stdin: { write: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { write: vi.fn(), end: vi.fn() };
  return child;
}

/**
 * Wrap plain text in a stream-json result event (NDJSON line).
 * The runner now uses --output-format stream-json, so stdout is NDJSON.
 */
function makeStreamResult(text: string, cost?: number): string {
  const event = {
    type: 'result',
    subtype: 'success',
    result: text,
    total_cost_usd: cost ?? 0.01,
    modelUsage: {
      'test-model': {
        inputTokens: 100,
        outputTokens: 50,
        cacheReadInputTokens: 0,
      },
    },
  };
  return JSON.stringify(event) + '\n';
}

function setupSpawn(opts: { stdout?: string; stderr?: string; code?: number }) {
  const child = makeFakeChild();
  // Schedule emission INSIDE the mock so events fire after spawn is invoked,
  // not after setupSpawn is called. This matters when the runner does async
  // pre-spawn work (e.g. snapshotting the worktree) — without this, the
  // microtask fires before spawn() attaches listeners and tests time out.

  spawnMock.mockImplementation(() => {
    queueMicrotask(() => {
      if (opts.stdout) {
        const streamOutput = opts.stdout.startsWith('{')
          ? opts.stdout
          : makeStreamResult(opts.stdout);
        child.stdout.emit('data', Buffer.from(streamOutput));
      }
      if (opts.stderr) child.stderr.emit('data', Buffer.from(opts.stderr));
      child.emit('close', opts.code ?? 0);
    });
    return child as never;
  });

  return child;
}

function setupSpawnError(err: Error) {
  const child = makeFakeChild();

  spawnMock.mockImplementation(() => {
    queueMicrotask(() => {
      child.emit('error', err);
    });
    return child as never;
  });
  return child;
}

/**
 * Mock execFile for git and lint/format commands.
 *
 * `untrackedFiles` is the post-agent untracked set (agent-created files). The
 * mock seeds the pre-agent baseline as empty by default — to model files that
 * existed pre-agent (and should be excluded from the agent's diff), pass
 * `preExistingUntracked`.
 *
 * commitFailOnce: if true, the first 'commit' call fails, the second succeeds
 * (tests retry logic).
 */
function setupGitExec(
  changedFiles: string[],
  untrackedFiles: string[] = [],
  opts?: { commitFailOnce?: boolean; preExistingUntracked?: string[] },
) {
  let commitAttempt = 0;
  let lsFilesCallCount = 0;
  const baselineUntracked = opts?.preExistingUntracked ?? [];

  // @ts-expect-error -- partial mock for test
  execFileMock.mockImplementation((_cmd: unknown, args: unknown, _opts: unknown, cb?: unknown) => {
    const callback =
      typeof _opts === 'function' ? _opts : (cb as ((...a: unknown[]) => void) | undefined);
    const cmdStr = typeof _cmd === 'string' ? _cmd : '';
    // gitExec now prepends `-c core.quotePath=false` to every git invocation;
    // strip it so the subcommand parsing below stays simple.
    const rawArgs = Array.isArray(args) ? args : [];
    const gitArgs =
      rawArgs[0] === '-c' && typeof rawArgs[1] === 'string' ? rawArgs.slice(2) : rawArgs;

    let stdout = '';
    let error: Error | null = null;

    if (cmdStr === 'git') {
      if (gitArgs[0] === 'diff' && gitArgs[1] === '--name-only') {
        stdout = changedFiles.join('\n');
      } else if (gitArgs[0] === 'ls-files') {
        // First call (pre-agent snapshot) → baseline; subsequent → post-agent.
        lsFilesCallCount++;
        const out = lsFilesCallCount === 1 ? baselineUntracked : untrackedFiles;
        stdout = out.join('\n');
      } else if (gitArgs[0] === 'commit') {
        commitAttempt++;
        if (opts?.commitFailOnce && commitAttempt === 1) {
          error = new Error('pre-commit hook failed');
        }
      }
      // add => empty stdout
    }
    // lint/format commands (non-git) => succeed silently

    if (callback) {
      if (error) {
        callback(error, { stdout: '', stderr: error.message });
      } else {
        callback(null, { stdout, stderr: '' });
      }
      return undefined as unknown;
    }
    if (error) throw error;
    return { stdout, stderr: '' } as unknown;
  });
}

/* ------------------------------------------------------------------ */
/*  Tests                                                              */
/* ------------------------------------------------------------------ */

describe('ClaudeCodeRunner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default execFile behavior — empty stdout, no error. Tests that need
    // specific git output call setupGitExec() to override. Without this
    // default, runner code that calls git outside the tested path (e.g.
    // pre-agent worktree snapshot) would hang on the unimplemented mock.

    (
      execFileMock as unknown as { mockImplementation: (fn: (...a: unknown[]) => unknown) => void }
    ).mockImplementation((..._args: unknown[]) => {
      const cb = _args.find((a) => typeof a === 'function') as
        ((...a: unknown[]) => void) | undefined;
      if (cb) cb(null, { stdout: '', stderr: '' });
      return undefined;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('buildPrompt', () => {
    it('omits lint/format instructions when no commands configured', () => {
      const prompt = buildPrompt(makeCtx());
      expect(prompt).not.toContain('pnpm lint');
      expect(prompt).not.toContain('pnpm format');
      expect(prompt).not.toContain('run `undefined`');
      expect(prompt).toContain('Read the relevant source files');
      expect(prompt).toContain('Implement the fix or feature');
    });

    it('includes lint/format when ctx.lintCommand and ctx.formatCommand set', () => {
      const prompt = buildPrompt(
        makeCtx({
          lintCommand: 'npm run lint',
          formatCommand: 'npm run format',
        }),
      );
      expect(prompt).toContain('`npm run lint`');
      expect(prompt).toContain('`npm run format`');
    });

    it('includes lint/format in CI error branch when commands set', () => {
      const prompt = buildPrompt(
        makeCtx({
          lintCommand: 'pnpm lint',
          formatCommand: 'pnpm format',
          ciErrors: 'Error: test failed',
        }),
      );
      expect(prompt).toContain('CI Failure Logs');
      expect(prompt).toContain('`pnpm lint`');
      expect(prompt).toContain('`pnpm format`');
    });

    it('includes only lintCommand when formatCommand is not set', () => {
      const prompt = buildPrompt(
        makeCtx({
          lintCommand: 'eslint .',
        }),
      );
      expect(prompt).toContain('`eslint .`');
      expect(prompt).not.toContain('format');
    });

    it('includes only formatCommand when lintCommand is not set', () => {
      const prompt = buildPrompt(
        makeCtx({
          formatCommand: 'prettier --write .',
        }),
      );
      expect(prompt).toContain('`prettier --write .`');
      expect(prompt).not.toMatch(/run `.*lint/);
    });

    it('uses dynamic step numbering (steps adjust when instructions omitted)', () => {
      const promptWithCmds = buildPrompt(
        makeCtx({
          lintCommand: 'npm run lint',
          formatCommand: 'npm run format',
        }),
      );
      const promptWithout = buildPrompt(makeCtx());

      const stepsWithCmds = promptWithCmds.match(/^\d+\./gm) ?? [];
      const stepsWithout = promptWithout.match(/^\d+\./gm) ?? [];
      expect(stepsWithCmds.length).toBeGreaterThan(stepsWithout.length);
    });

    it('CI branch with only lintCommand omits format instructions', () => {
      const prompt = buildPrompt(
        makeCtx({
          lintCommand: 'eslint .',
          ciErrors: 'lint error',
        }),
      );
      expect(prompt).toContain('`eslint .`');
      expect(prompt).not.toContain('formatting/prettier');
    });

    it('CI branch with only formatCommand includes format-specific step', () => {
      const prompt = buildPrompt(
        makeCtx({
          formatCommand: 'prettier --write .',
          ciErrors: 'format error',
        }),
      );
      expect(prompt).toContain('formatting/prettier');
      expect(prompt).toContain('`prettier --write .`');
    });

    it('handles non-numeric issueId without hash prefix', () => {
      const prompt = buildPrompt(makeCtx({ issueId: 'PROJ-42' }));
      expect(prompt).toContain('issue PROJ-42');
      expect(prompt).not.toContain('issue #PROJ-42');
    });

    it('handles numeric issueId with hash prefix', () => {
      const prompt = buildPrompt(makeCtx({ issueId: '42' }));
      expect(prompt).toContain('issue #42');
    });

    it('includes episodic context when provided', () => {
      const prompt = buildPrompt(
        makeCtx({
          episodicContext: '## Previous Run\n- Fixed a similar issue in utils.ts',
        }),
      );
      expect(prompt).toContain('## Previous Run');
      expect(prompt).toContain('Fixed a similar issue in utils.ts');
    });

    it('includes memory episodes when memory is provided', () => {
      const prompt = buildPrompt(
        makeCtx({
          memory: {
            episodic: {
              search: vi.fn().mockReturnValue([
                { key: 'issue-42-run-1', metadata: { summary: 'First attempt failed' } },
                { key: 'issue-42-run-2', metadata: { summary: 'Partial fix applied' } },
              ]),
              add: vi.fn(),
              remove: vi.fn(),
              all: vi.fn(),
            },
          } as unknown as AgentContext['memory'],
        }),
      );
      expect(prompt).toContain('## Previous Context');
      expect(prompt).toContain('First attempt failed');
      expect(prompt).toContain('Partial fix applied');
    });

    it('uses episode key when metadata lacks summary', () => {
      const prompt = buildPrompt(
        makeCtx({
          memory: {
            episodic: {
              search: vi.fn().mockReturnValue([{ key: 'issue-42-data', metadata: {} }]),
              add: vi.fn(),
              remove: vi.fn(),
              all: vi.fn(),
            },
          } as unknown as AgentContext['memory'],
        }),
      );
      expect(prompt).toContain('issue-42-data');
    });

    it('skips memory section when no episodes match', () => {
      const prompt = buildPrompt(
        makeCtx({
          memory: {
            episodic: {
              search: vi.fn().mockReturnValue([]),
              add: vi.fn(),
              remove: vi.fn(),
              all: vi.fn(),
            },
          } as unknown as AgentContext['memory'],
        }),
      );
      expect(prompt).not.toContain('## Previous Context');
    });

    it('includes review findings section when reviewFindings provided', () => {
      const prompt = buildPrompt(
        makeCtx({
          reviewFindings:
            '### Review by security-agent\n\nFound SQL injection vulnerability in user input handling.',
        }),
      );
      expect(prompt).toContain('## Review Findings');
      expect(prompt).toContain('### Review by security-agent');
      expect(prompt).toContain('SQL injection vulnerability');
      expect(prompt).toContain('Read the review findings above carefully');
      expect(prompt).toContain('Address all the review findings');
    });

    it('review findings branch includes lint/format instructions when commands set', () => {
      const prompt = buildPrompt(
        makeCtx({
          reviewFindings: '### Review\n\nPlease add tests.',
          lintCommand: 'pnpm lint',
          formatCommand: 'pnpm format',
        }),
      );
      expect(prompt).toContain('## Review Findings');
      expect(prompt).toContain('`pnpm lint`');
      expect(prompt).toContain('`pnpm format`');
    });

    it('includes constraints section in review findings branch', () => {
      const prompt = buildPrompt(
        makeCtx({
          reviewFindings: '### Review\n\nPlease add tests.',
          constraints: {
            maxFilesPerChange: 15,
            requireTests: true,
            blockedPaths: ['.github/workflows/**', '.ai-sdlc/**'],
          },
        }),
      );
      expect(prompt).toContain('## Constraints');
      expect(prompt).toContain('Tests required: true');
      expect(prompt).toContain('.github/workflows/**, .ai-sdlc/**');
    });

    // AISDLC-1478: the file count is a warning-level guideline, never under "enforced".
    it('describes a set file limit as a warning-level guideline, not enforced', () => {
      const prompt = buildPrompt(makeCtx());
      const enforced = prompt.slice(
        prompt.indexOf('## Constraints (enforced'),
        prompt.indexOf('## Guidelines'),
      );
      expect(enforced).not.toMatch(/files/i);
      expect(prompt).toContain('## Guidelines (warning-level, not enforced)');
      const fileLines = prompt.split('\n').filter((l) => /at most 10 files/.test(l));
      expect(fileLines.length).toBeGreaterThan(0);
      for (const l of fileLines) {
        expect(l).toContain('not enforced');
        expect(l).not.toMatch(/rejected/);
      }
    });

    it('omits every file-limit line when maxFilesPerChange is unset', () => {
      const base = { requireTests: true, blockedPaths: ['.ai-sdlc/**'] };
      for (const extra of [{}, { ciErrors: 'boom' }, { reviewFindings: 'fix it' }]) {
        const prompt = buildPrompt(makeCtx({ ...extra, constraints: base }));
        expect(prompt).not.toMatch(/files to change|at most \d+ files|undefined/);
        expect(prompt).not.toContain('## Guidelines');
      }
    });
  });

  describe('parseTokenUsage', () => {
    it('parses input/output token counts', () => {
      const result = parseTokenUsage('Input tokens: 1,234\nOutput tokens: 5,678', 'test-model');
      expect(result).toEqual({
        inputTokens: 1234,
        outputTokens: 5678,
        model: 'test-model',
      });
    });

    it('returns undefined when no token info in stderr', () => {
      expect(parseTokenUsage('some random output', 'model')).toBeUndefined();
    });

    it('parses total tokens and estimates split', () => {
      const result = parseTokenUsage('Total tokens: 10000', 'model');
      expect(result).toBeDefined();
      expect(result!.inputTokens).toBe(7000);
      expect(result!.outputTokens).toBe(3000);
    });

    it('handles input-only match', () => {
      const result = parseTokenUsage('Input tokens: 500', 'model');
      expect(result).toEqual({
        inputTokens: 500,
        outputTokens: 0,
        model: 'model',
      });
    });

    it('parses cache read tokens', () => {
      const result = parseTokenUsage(
        'Input tokens: 1000\nOutput tokens: 500\nCache read tokens: 200',
        'model',
      );
      expect(result).toEqual({
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 200,
        model: 'model',
      });
    });

    it('parses cache hit tokens variant', () => {
      const result = parseTokenUsage(
        'Input tokens: 800\nOutput tokens: 400\nCache hit tokens: 150',
        'model',
      );
      expect(result!.cacheReadTokens).toBe(150);
    });

    it('returns undefined for empty string', () => {
      expect(parseTokenUsage('', 'model')).toBeUndefined();
    });
  });

  describe('run()', () => {
    it('returns success with changed files when claude exits 0', async () => {
      setupSpawn({ stdout: 'I fixed the widget in widget.ts', stderr: '' });
      setupGitExec(['src/widget.ts']);

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.success).toBe(true);
      expect(result.filesChanged).toEqual(['src/widget.ts']);
      expect(result.summary).toContain('I fixed the widget');
    });

    it('spawns claude with correct arguments and writes prompt via stdin', async () => {
      const child = setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['file.ts']);

      const runner = new ClaudeCodeRunner();
      await runner.run(makeCtx());

      expect(spawnMock).toHaveBeenCalledTimes(1);
      const [cmd, args, opts] = spawnMock.mock.calls[0];
      expect(cmd).toBe('claude');
      expect(args).toContain('-p');
      expect(args).toContain('--model');
      expect(args).toContain('--allowedTools');
      expect((opts as Record<string, unknown>).cwd).toBe('/tmp/repo');
      expect((opts as Record<string, unknown>).stdio).toEqual(['pipe', 'pipe', 'pipe']);

      // Prompt written to stdin
      expect(child.stdin.write).toHaveBeenCalledTimes(1);
      expect(child.stdin.end).toHaveBeenCalledTimes(1);
    });

    it('uses ctx.model when provided', async () => {
      setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['f.ts']);

      const runner = new ClaudeCodeRunner();
      await runner.run(makeCtx({ model: 'claude-opus-4-6' }));

      const [, args] = spawnMock.mock.calls[0];
      const modelIdx = (args as string[]).indexOf('--model');
      expect((args as string[])[modelIdx + 1]).toBe('claude-opus-4-6');
    });

    it('defaults --model to the central Sonnet id and honours AI_SDLC_MODEL (AISDLC-690)', async () => {
      const modelArg = () => {
        const args = spawnMock.mock.calls.at(-1)![1] as string[];
        return args[args.indexOf('--model') + 1];
      };
      setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['f.ts']);
      delete process.env.AI_SDLC_MODEL;
      await new ClaudeCodeRunner().run(makeCtx());
      expect(modelArg()).toBe(CLAUDE_SONNET_MODEL_ID);

      vi.stubEnv('AI_SDLC_MODEL', 'pinned-model');
      try {
        setupSpawn({ stdout: 'done', stderr: '' });
        setupGitExec(['f.ts']);
        await new ClaudeCodeRunner().run(makeCtx());
        expect(modelArg()).toBe('pinned-model');
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('uses ctx.allowedTools when provided', async () => {
      setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['f.ts']);

      const runner = new ClaudeCodeRunner();
      await runner.run(makeCtx({ allowedTools: ['Read', 'Write'] }));

      const [, args] = spawnMock.mock.calls[0];
      const toolsIdx = (args as string[]).indexOf('--allowedTools');
      expect((args as string[])[toolsIdx + 1]).toBe('Read,Write');
    });

    it('returns failure when claude exits with non-zero code', async () => {
      setupSpawn({ stdout: '', stderr: 'claude error', code: 1 });

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.success).toBe(false);
      expect(result.error).toContain('claude exited with code 1');
    });

    it('returns failure when spawn emits error', async () => {
      setupSpawnError(new Error('ENOENT: claude not found'));

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.success).toBe(false);
      expect(result.error).toContain('ENOENT');
    });

    it('returns failure when no files changed', async () => {
      setupSpawn({ stdout: 'No changes', stderr: '' });
      setupGitExec([], []);

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.success).toBe(false);
      expect(result.error).toBe('No files were modified');
      expect(result.summary).toBe('Agent made no changes');
    });

    it('includes untracked files in filesChanged', async () => {
      setupSpawn({ stdout: 'Created new file', stderr: '' });
      setupGitExec(['modified.ts'], ['new.ts']);

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.success).toBe(true);
      expect(result.filesChanged).toEqual(['modified.ts', 'new.ts']);
    });

    it('excludes pre-existing untracked files from filesChanged (AISDLC-68 fix)', async () => {
      // The agent created `new.ts`. The user's worktree had stale `.db-wal`
      // and `draft.md` untracked before the agent ran — those must NOT end
      // up in the agent's filesChanged or commit.
      setupSpawn({ stdout: 'Created new file', stderr: '' });
      setupGitExec(['modified.ts'], ['.db-wal', 'draft.md', 'new.ts'], {
        preExistingUntracked: ['.db-wal', 'draft.md'],
      });

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.success).toBe(true);
      expect(result.filesChanged).toEqual(['modified.ts', 'new.ts']);
      expect(result.filesChanged).not.toContain('.db-wal');
      expect(result.filesChanged).not.toContain('draft.md');

      // git add must be called with explicit file args, NOT `-A`
      const addCalls = execFileMock.mock.calls.filter(
        (c) => c[0] === 'git' && Array.isArray(c[1]) && c[1].includes('add'),
      );
      for (const call of addCalls) {
        const args = call[1] as string[];
        expect(args).not.toContain('-A');
        expect(args).toContain('--');
      }
    });

    it('stages, runs autofix, and commits', async () => {
      setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['src/widget.ts']);

      const runner = new ClaudeCodeRunner();
      await runner.run(makeCtx());

      // git add should be called (at least twice: once before autofix, once after)
      const addCalls = execFileMock.mock.calls.filter(
        (c) => c[0] === 'git' && Array.isArray(c[1]) && c[1].includes('add'),
      );
      expect(addCalls.length).toBeGreaterThanOrEqual(2);

      // git commit should be called
      const commitCall = execFileMock.mock.calls.find(
        (c) => c[0] === 'git' && Array.isArray(c[1]) && c[1].includes('commit'),
      );
      expect(commitCall).toBeTruthy();
    });

    it('retries commit on pre-commit hook failure', async () => {
      setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['src/widget.ts'], [], { commitFailOnce: true });

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.success).toBe(true);

      // Commit should have been called twice
      const commitCalls = execFileMock.mock.calls.filter(
        (c) => c[0] === 'git' && Array.isArray(c[1]) && c[1].includes('commit'),
      );
      expect(commitCalls.length).toBe(2);
    });

    it('uses custom commitMessageTemplate and commitCoAuthor', async () => {
      setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['f.ts']);

      const runner = new ClaudeCodeRunner();
      await runner.run(
        makeCtx({
          commitMessageTemplate: 'fix({issueNumber}): {issueTitle}',
          commitCoAuthor: 'ClaudeBot <claude@test.com>',
        }),
      );

      const commitCall = execFileMock.mock.calls.find(
        (c) => c[0] === 'git' && Array.isArray(c[1]) && c[1].includes('commit'),
      );
      const commitArgs = commitCall![1] as string[];
      const msg = commitArgs[commitArgs.indexOf('-m') + 1];
      expect(msg).toContain('fix(42): Fix the widget');
      expect(msg).toContain('ClaudeBot <claude@test.com>');
    });

    it('parses token usage from stderr', async () => {
      setupSpawn({
        stdout: 'done',
        stderr: 'Input tokens: 2,000\nOutput tokens: 800\nCache read tokens: 500',
      });
      setupGitExec(['f.ts']);

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.tokenUsage).toBeDefined();
      expect(result.tokenUsage!.inputTokens).toBe(2000);
      expect(result.tokenUsage!.outputTokens).toBe(800);
      expect(result.tokenUsage!.cacheReadTokens).toBe(500);
    });

    it('includes tokenUsage even when no files changed', async () => {
      setupSpawn({
        stdout: 'nothing',
        stderr: 'Input tokens: 300\nOutput tokens: 100',
      });
      setupGitExec([], []);

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.success).toBe(false);
      expect(result.tokenUsage).toBeDefined();
      expect(result.tokenUsage!.inputTokens).toBe(300);
    });

    it('truncates summary to 2000 chars', async () => {
      const longOutput = 'a'.repeat(3000);
      setupSpawn({ stdout: longOutput, stderr: '' });
      setupGitExec(['f.ts']);

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.success).toBe(true);
      expect(result.summary.length).toBe(2000);
    });

    it('handles non-Error thrown values', async () => {
      spawnMock.mockImplementation(() => {
        throw 'unexpected string error';
      });

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(makeCtx());

      expect(result.success).toBe(false);
      expect(result.error).toBe('unexpected string error');
    });

    it('uses ctx.timeoutMs when provided', async () => {
      setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['f.ts']);

      const runner = new ClaudeCodeRunner();
      await runner.run(makeCtx({ timeoutMs: 60000 }));

      const [, , opts] = spawnMock.mock.calls[0];
      expect((opts as Record<string, unknown>).timeout).toBe(60000);
    });

    it('runs lint and format commands during autofix', async () => {
      setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['f.ts']);

      const runner = new ClaudeCodeRunner();
      await runner.run(
        makeCtx({
          lintCommand: 'eslint --fix .',
          formatCommand: 'prettier --write .',
        }),
      );

      // Check that format and lint commands were invoked
      const prettierCall = execFileMock.mock.calls.find((c) => c[0] === 'prettier');
      expect(prettierCall).toBeTruthy();

      const eslintCall = execFileMock.mock.calls.find((c) => c[0] === 'eslint');
      expect(eslintCall).toBeTruthy();
    });

    it('autofix continues even if lint/format commands fail', async () => {
      let _callCount = 0;
      setupSpawn({ stdout: 'done', stderr: '' });

      // Override execFile to fail on lint/format but succeed on git
      execFileMock.mockImplementation(
        // @ts-expect-error -- partial mock for test
        (_cmd: unknown, args: unknown, _opts: unknown, cb?: unknown) => {
          const callback =
            typeof _opts === 'function' ? _opts : (cb as ((...a: unknown[]) => void) | undefined);
          const cmdStr = typeof _cmd === 'string' ? _cmd : '';
          // Strip the gitExec-injected `-c core.quotePath=false` prefix.
          const rawArgs = Array.isArray(args) ? args : [];
          const gitArgs =
            rawArgs[0] === '-c' && typeof rawArgs[1] === 'string' ? rawArgs.slice(2) : rawArgs;
          _callCount++;

          let stdout = '';

          if (cmdStr === 'git') {
            if (gitArgs[0] === 'diff' && gitArgs[1] === '--name-only') {
              stdout = 'f.ts';
            } else if (gitArgs[0] === 'ls-files') {
              stdout = '';
            }
            if (callback) {
              callback(null, { stdout, stderr: '' });
              return undefined as unknown;
            }
            return { stdout, stderr: '' } as unknown;
          }

          // Non-git commands (lint/format) fail
          if (callback) {
            callback(new Error('lint failed'), { stdout: '', stderr: 'lint error' });
            return undefined as unknown;
          }
          throw new Error('lint failed');
        },
      );

      const runner = new ClaudeCodeRunner();
      const result = await runner.run(
        makeCtx({
          lintCommand: 'eslint --fix .',
          formatCommand: 'prettier --write .',
        }),
      );

      // Should still succeed since lint/format failures are non-fatal
      expect(result.success).toBe(true);
    });
  });

  describe('GitHubActionsRunner alias', () => {
    it('is an alias for ClaudeCodeRunner', () => {
      expect(GitHubActionsRunner).toBe(ClaudeCodeRunner);
    });
  });

  describe('child environment and output cap (AISDLC-1396)', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    function childEnv(): NodeJS.ProcessEnv {
      const [, , opts] = spawnMock.mock.calls[0];
      return (opts as { env: NodeJS.ProcessEnv }).env;
    }

    it('drops secrets not on the allow-list and keeps its own credential', async () => {
      vi.stubEnv('GITHUB_TOKEN', 'secret-not-for-the-agent');
      vi.stubEnv('ANTHROPIC_API_KEY', 'runner-credential');
      setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['f.ts']);

      await new ClaudeCodeRunner().run(makeCtx());

      const env = childEnv();
      expect(env.GITHUB_TOKEN).toBeUndefined();
      expect(env.ANTHROPIC_API_KEY).toBe('runner-credential');
      expect(env.PATH).toBe(process.env.PATH);
    });

    it('passes names listed in AI_SDLC_RUNNER_ENV_PASSTHROUGH through', async () => {
      vi.stubEnv('FOO', 'bar');
      vi.stubEnv('AI_SDLC_RUNNER_ENV_PASSTHROUGH', 'FOO');
      setupSpawn({ stdout: 'done', stderr: '' });
      setupGitExec(['f.ts']);

      await new ClaudeCodeRunner().run(makeCtx());

      expect(childEnv().FOO).toBe('bar');
    });

    it('keeps the tail of output past the cap and says so in the result', async () => {
      vi.stubEnv('AI_SDLC_RUNNER_OUTPUT_CAP_BYTES', '64');
      const big = 'y'.repeat(1000);
      setupSpawn({ stdout: 'done', stderr: big });
      setupGitExec(['f.ts']);

      const result = await new ClaudeCodeRunner().run(makeCtx());

      expect(result.success).toBe(true);
      expect(result.outputTruncatedBytes).toBe(big.length - 64);
      expect(result.summary).toContain('[output truncated');
      expect(result.summary).toContain('done');
      expect(result.summary.length).toBeLessThan(200);
    });

    it('discards an unterminated stdout line longer than the cap', async () => {
      vi.stubEnv('AI_SDLC_RUNNER_OUTPUT_CAP_BYTES', '64');
      const runaway = '{' + 'z'.repeat(999);
      setupSpawn({ stdout: makeStreamResult('done') + runaway, stderr: '' });
      setupGitExec(['f.ts']);

      const result = await new ClaudeCodeRunner().run(makeCtx());

      expect(result.success).toBe(true);
      expect(result.outputTruncatedBytes).toBe(runaway.length);
      expect(result.summary).toContain('done');
    });
  });
});
