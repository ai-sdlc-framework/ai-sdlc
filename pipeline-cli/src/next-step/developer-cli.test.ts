/**
 * RFC-0074: instructions any CLI can run, and a run that keeps the CLI it started with. Every
 * flow test runs through both the Machine and the workflow engine.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fail, ok } from '../__test-helpers/fake-runner.js';
import {
  DEV_RETURN,
  makeHarness,
  makeTask,
  type Harness,
} from '../__test-helpers/next-step-fixtures.js';
import type { AggregatedVerdict } from '../types.js';
import { workflowNextStep } from '../workflow/execute-host.js';
import { chooseDeveloperCli, DEVELOPER_CLI_CONFIG_PATH, freshRunRefusal } from './developer-cli.js';
import { neutralShape, nextStep, readState, writeState, type NextStepDeps } from './next-step.js';
import { bootstrapPromptFor } from './review-prepare.js';
import { STAGED_REPORT_SHAPE } from './staged-round.js';
import type { Instruction, NextStepContext, ReviewRoundState } from './types.js';

let h: Harness;
let ctx: NextStepContext;
let worktree: string;

const BASE_SHOW = /^git show origin\/main:\.ai-sdlc\/execute\.yaml$/;
const DEV_JSON = JSON.stringify(DEV_RETURN);
const PR = 'https://github.com/o/r/pull/9';
const TOOL_NAMES = /Agent tool|subagent|ai-sdlc:|\bRead\b|\bBash\b|\bWrite\b/;

const review: ReviewRoundState = {
  round: 1,
  spawned: [
    {
      reviewer: 'code-reviewer',
      agent: 'code-reviewer-codex',
      harness: 'codex',
      leafModel: 'm',
      promptFile: '/files/code.md',
    },
    {
      reviewer: 'security-reviewer',
      agent: 'security-reviewer',
      harness: 'claude-code',
      leafModel: 'm',
      model: 'opus',
      promptFile: '/files/sec-1.md',
      promptParts: ['/files/sec-1.md', '/files/sec-2.md'],
    },
  ],
  autoApproved: [],
  headSha: 'h',
  nonce: 'n',
  harnessNote: '',
  classifier: { reviewers: [], confidence: 1, fellOpen: false },
  incremental: {
    reason: 'no-marker',
    skip: false,
    deltaOnly: false,
    deltaSize: 0,
    lastReviewedSha: null,
    contentHash: 'c',
  },
};

const approved: AggregatedVerdict = {
  approved: true,
  counts: { critical: 0, major: 0, minor: 0, suggestion: 0 },
  decision: 'APPROVED',
  verdicts: [],
  harnessNote: '',
  summary: '',
};

const deps: Partial<NextStepDeps> = {
  runVerify: async () => ({
    ok: true,
    results: [],
    verifications: { build: 'passed', test: 'passed', lint: 'passed', format: 'passed' },
  }),
  initTask: async () => ({
    ok: true,
    branch: 'b',
    worktreePath: worktree,
    task: makeTask(),
    fromStatus: 'To Do',
    promptFile: '/files/developer-prompt-1.md',
    model: 'sonnet',
  }),
  prepareReview: async () => ({ kind: 'spawn', review, classifierLine: 'c' }),
  finalizeReview: async () => ({ ok: true, verdict: approved, warnings: [] }),
  leasePreflight: () => ({ status: 'skipped', blocking: false, failing: [], message: '' }),
  preSignRebase: async () => ({ kind: 'skipped', reason: 'up to date' }),
  ship: async (_c, s) => ({
    action: 'done',
    taskId: s.taskId,
    branch: s.branch,
    worktreePath: s.worktreePath,
    outcome: 'approved',
    prUrl: PR,
    siblingPrUrls: [],
    iterations: 1,
    developer: s.developer,
    reviews: null,
  }),
};

beforeEach(() => {
  h = makeHarness();
  ctx = h.ctx;
  worktree = join(h.root, '.worktrees', 'aisdlc-900');
  mkdirSync(worktree, { recursive: true });
});
afterEach(() => h.cleanup());

/** The project default as committed on the base ref. */
function baseDefault(value: string): void {
  h.runner.on(BASE_SHOW, ok(`execute:\n  developerCli: ${value}\n`));
}

function noBaseFiles(): void {
  h.runner.on(/^git show /, fail('none'));
}

const task = 'AISDLC-900';

describe('project default and launch option', () => {
  it('takes the launch option over the project default', async () => {
    baseDefault('codex');
    expect(await chooseDeveloperCli(ctx, 'claude')).toEqual({ ok: true, cli: 'claude' });
  });

  it('takes the project default over claude', async () => {
    baseDefault('codex');
    const got = await chooseDeveloperCli(ctx);
    expect(got.ok === false && got.reason).toContain('Codex driver has not landed');
  });

  it('is claude when neither is set', async () => {
    noBaseFiles();
    expect(await chooseDeveloperCli(ctx)).toEqual({ ok: true, cli: 'claude' });
  });

  it('refuses an unknown value', async () => {
    baseDefault('cursor');
    const got = await chooseDeveloperCli(ctx);
    expect(got.ok === false && got.reason).toContain("unknown developer CLI 'cursor'");
  });

  it('reads the base ref, so an edit in the working tree changes nothing', async () => {
    baseDefault('claude');
    mkdirSync(join(h.root, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(h.root, DEVELOPER_CLI_CONFIG_PATH),
      'execute:\n  developerCli: codex\n',
      'utf8',
    );
    expect(await chooseDeveloperCli(ctx)).toEqual({ ok: true, cli: 'claude' });
  });
});

describe('neutral report shapes', () => {
  it('drops the tool names of every report shape', () => {
    expect(neutralShape(STAGED_REPORT_SHAPE)).not.toMatch(TOOL_NAMES);
  });
});

describe.each([
  ['the machine', nextStep],
  ['the workflow engine', workflowNextStep],
])('%s', (_name, step) => {
  beforeEach(noBaseFiles);

  const start = async (): Promise<Instruction> => (await step(ctx, { task }, deps)).instruction;

  /** A driver that knows only the role, the prompt file(s) and the output shape. */
  it('gives a driver all it needs without a tool name', async () => {
    const developer = await start();
    if (developer.action !== 'spawn-developer') throw new Error(developer.action);
    const { role, promptFile, outputShape } = developer;
    expect(role).toBe('developer');
    expect(promptFile).toBe('/files/developer-prompt-1.md');
    expect(JSON.stringify({ role, promptFile, outputShape })).not.toMatch(TOOL_NAMES);
    const reply = JSON.parse(outputShape) as object;
    expect(Object.keys(DEV_RETURN).every((k) => k in reply)).toBe(true);

    const reviewers = (await step(ctx, { task, result: DEV_JSON }, deps)).instruction;
    if (reviewers.action !== 'spawn-reviewers') throw new Error(reviewers.action);
    const neutral = reviewers.reviewers.map((r) => ({
      role: r.role,
      promptFile: r.promptFile,
      promptParts: r.promptParts,
    }));
    expect(JSON.stringify({ neutral, shape: reviewers.outputShape })).not.toMatch(TOOL_NAMES);
    expect(neutral.map((r) => r.role)).toEqual(['code-reviewer-codex', 'security-reviewer']);

    const entry = reviewers.outputShape.slice('{"reviewers":['.length, -2);
    const result = `{"reviewers":[${neutral
      .map((r) =>
        entry
          .replace('<role>', r.role)
          .replace('true|false', 'true')
          .replace('critical|major|minor|suggestion', 'minor'),
      )
      .join(',')}]}`;
    const done = (await step(ctx, { task, result }, deps)).instruction;
    expect(done.action).toBe('done');
  });

  it('keeps the fields execute.md reads', async () => {
    const developer = await start();
    const reply = `node /cli/bin/ai-sdlc-pipeline.mjs next-step --task ${task} --state ${ctx.statePath} --result -`;
    expect(developer).toMatchObject({
      action: 'spawn-developer',
      agent: 'ai-sdlc:developer',
      promptFile: '/files/developer-prompt-1.md',
      cwd: worktree,
      model: 'sonnet',
      reply,
    });
    const reviewers = (await step(ctx, { task, result: DEV_JSON }, deps)).instruction;
    if (reviewers.action !== 'spawn-reviewers') throw new Error(reviewers.action);
    expect(reviewers.reply).toBe(reply);
    expect(reviewers.replyShape).toContain('"agentId":"<agentId the Agent tool returned>"');
    expect(reviewers.reviewers.map(({ role: _role, ...present }) => present)).toEqual([
      {
        agent: 'code-reviewer-codex',
        subagentType: 'ai-sdlc:code-reviewer-codex',
        promptFile: '/files/code.md',
        bootstrapPrompt: bootstrapPromptFor('/files/code.md'),
      },
      {
        agent: 'security-reviewer',
        subagentType: 'ai-sdlc:security-reviewer',
        promptFile: '/files/sec-1.md',
        promptParts: ['/files/sec-1.md', '/files/sec-2.md'],
        bootstrapPrompt: bootstrapPromptFor('/files/sec-1.md', [
          '/files/sec-1.md',
          '/files/sec-2.md',
        ]),
        model: 'opus',
      },
    ]);
  });

  it('records the CLI in the state file', async () => {
    await start();
    expect(readState(ctx.statePath)?.developerCli).toBe('claude');
  });

  it('resumes an old state file as Claude Code', async () => {
    await start();
    const state = readState(ctx.statePath)!;
    delete state.developerCli;
    writeState(ctx.statePath, state);

    const other = await step(ctx, { task, cli: 'codex', result: DEV_JSON }, deps);
    expect(other.instruction.action).toBe('stop');
    const same = await step(ctx, { task, result: DEV_JSON }, deps);
    expect(same.instruction.action).toBe('spawn-reviewers');
  });

  it.each([
    ['claude', 'codex'],
    ['codex', 'claude'],
  ] as const)('refuses a %s run resumed from %s, writing nothing', async (run, caller) => {
    await start();
    writeState(ctx.statePath, { ...readState(ctx.statePath)!, developerCli: run });
    const before = readFileSync(ctx.statePath, 'utf8');
    const calls = h.runner.calls.length;

    for (const result of [DEV_JSON, undefined]) {
      const out = await step(ctx, { task, cli: caller, ...(result ? { result } : {}) }, deps);
      expect(out.exitCode).toBe(1);
      expect(out.instruction.action === 'stop' && out.instruction.reason).toContain(`--cli ${run}`);
    }
    expect(readFileSync(ctx.statePath, 'utf8')).toBe(before);
    expect(h.runner.calls.length).toBe(calls);
  });

  it('lets the other CLI read a run whose pull request is open', async () => {
    await start();
    await step(ctx, { task, result: DEV_JSON }, deps);
    const result = JSON.stringify({ reviewers: [{ agent: 'x', approved: true }] });
    await step(ctx, { task, result }, deps);
    const out = await step(ctx, { task, cli: 'codex' }, deps);
    expect(out.instruction.action).toBe('done');
  });

  it('stops a new Codex run before any state exists', async () => {
    const out = await step(ctx, { task, cli: 'codex' }, deps);
    expect(out.instruction.action === 'stop' && out.instruction.reason).toContain(
      'Codex driver has not landed',
    );
    expect(existsSync(ctx.statePath)).toBe(false);
  });
});

describe('--fresh', () => {
  beforeEach(() => mkdirSync(dirname(ctx.statePath), { recursive: true }));
  const save = (over: object): void =>
    writeFileSync(
      ctx.statePath,
      JSON.stringify({ taskId: task, worktreePath: worktree, phase: 'aborted', ...over }),
      'utf8',
    );

  it('refuses to discard a run of the other CLI that still has its worktree', () => {
    save({ developerCli: 'claude' });
    expect(freshRunRefusal(ctx.statePath, 'codex', existsSync)).toContain('--cli claude');
    expect(freshRunRefusal(ctx.statePath, undefined, existsSync)).toBeNull();
  });

  it('allows either CLI once the worktree is gone', () => {
    save({ developerCli: 'claude' });
    rmSync(worktree, { recursive: true });
    expect(freshRunRefusal(ctx.statePath, 'codex', existsSync)).toBeNull();
  });

  it('allows a run with no readable state file', () => {
    expect(freshRunRefusal(ctx.statePath, 'codex', existsSync)).toBeNull();
    writeFileSync(ctx.statePath, 'junk', 'utf8');
    expect(freshRunRefusal(ctx.statePath, 'codex', existsSync)).toBeNull();
  });
});
