/**
 * State-machine tests for `next-step` (AISDLC-762 AC-3).
 *
 * The collaborators (init, review-prepare, review-finalize, rebase, ship) are
 * injected so these tests pin the MACHINE: which instruction comes back for
 * which result, what state survives between calls, and how many orchestration
 * calls a run costs (AC-2). The collaborators have their own suites.
 */

import { existsSync, readdirSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../__test-helpers/fake-runner.js';
import * as resumeDecision from './resume-decision.js';
import {
  DEV_RETURN,
  makeHarness,
  makeTask,
  writeDemoTaskFile,
  type Harness,
} from '../__test-helpers/next-step-fixtures.js';
import type { AggregatedVerdict, ReviewerVerdict } from '../types.js';
import { loadReviewState } from '../incremental-review/review-rounds.js';
import { approvedWithoutReviewers, finalizeReview } from './review-finalize.js';
import { bootstrapPromptFor } from './review-prepare.js';
import {
  DEFAULT_DEVELOPER_BUDGET_MINUTES,
  developerBudgetMinutes,
  extractJson,
  readState,
  writeState,
  type NextStepDeps,
} from './next-step.js';
import { HEARTBEAT_INTERVAL_MS } from './session.js';
import { workflowNextStep } from '../workflow/execute-host.js';
import type {
  DoneInstruction,
  Instruction,
  NextStepContext,
  NextStepState,
  ReviewRoundState,
} from './types.js';

let h: Harness;
let ctx: NextStepContext;
let shipped: NextStepState[];
let worktree: string;

const DEV_JSON = JSON.stringify(DEV_RETURN);
const reviewersJson = (approved = true): string =>
  JSON.stringify({
    reviewers: ['code-reviewer-codex', 'security-reviewer'].map((agent, i) => ({
      agent,
      agentId: `a${i}`,
      approved,
      findings: approved ? [] : [{ severity: 'major', file: 'x.ts', line: 1, message: 'fix me' }],
      summary: 's',
    })),
  });

const verdict = (approved: boolean): AggregatedVerdict => {
  const verdicts: ReviewerVerdict[] = [
    {
      agentId: 'code-reviewer-codex',
      harness: 'codex',
      approved,
      findings: approved ? [] : [{ severity: 'major', file: 'x.ts', line: 1, message: 'fix me' }],
    },
  ];
  return {
    approved,
    counts: { critical: 0, major: approved ? 0 : 1, minor: 0, suggestion: 0 },
    decision: approved ? 'APPROVED' : 'CHANGES_REQUESTED',
    verdicts,
    harnessNote: '',
    summary: '',
  };
};

function reviewRound(round: number): ReviewRoundState {
  return {
    round,
    spawned: [
      {
        reviewer: 'code-reviewer',
        agent: 'code-reviewer-codex',
        harness: 'codex',
        leafModel: 'm',
        promptFile: `/files/review-r${round}-code.md`,
      },
      {
        reviewer: 'security-reviewer',
        agent: 'security-reviewer',
        harness: 'claude-code',
        leafModel: 'm',
        model: 'opus',
        promptFile: `/files/review-r${round}-sec.md`,
      },
    ],
    autoApproved: [],
    headSha: 'h',
    nonce: 'n',
    harnessNote: '',
    classifier: { reviewers: ['testing', 'critic', 'security'], confidence: 1, fellOpen: false },
    incremental: {
      reason: 'no-marker',
      skip: false,
      deltaOnly: false,
      deltaSize: 0,
      lastReviewedSha: null,
      contentHash: 'c',
    },
  };
}

interface Script {
  /** Verdict approval per review round, in order (default: always approved). */
  approvals?: boolean[];
  /** Rebase outcome per approved review, in order (default: skipped). */
  rebases?: Array<'skipped' | 'unchanged' | 'changed' | 'failed'>;
  prepare?: NextStepDeps['prepareReview'];
  /** Exit code of each machine verify run, in order (default: always green). */
  verifyExits?: number[];
}

let counters: {
  prepared: number;
  finalized: number;
  rebased: number;
  devPrompts: Array<{ iteration?: number; feedback?: string; resume?: string }>;
  verified: number;
  narrowFrom: Array<string | undefined>;
};

function deps(script: Script = {}): Partial<NextStepDeps> {
  const approvals = script.approvals ?? [];
  const rebases = script.rebases ?? [];
  const verifyExits = script.verifyExits ?? [];
  return {
    initTask: async () => ({
      ok: true,
      branch: 'ai-sdlc/aisdlc-900-demo-task',
      worktreePath: worktree,
      task: makeTask(),
      fromStatus: 'To Do',
      promptFile: '/files/developer-prompt-1.md',
      model: 'sonnet',
    }),
    prepareReview:
      script.prepare ??
      (async (_c, _s, round) => {
        counters.prepared += 1;
        return {
          kind: 'spawn',
          review: reviewRound(round),
          classifierLine: 'Classifier decision: [x]',
        };
      }),
    finalizeReview: async () => {
      const approved = approvals[counters.finalized] ?? true;
      counters.finalized += 1;
      return { ok: true, verdict: verdict(approved), warnings: [] };
    },
    preSignRebase: async () => {
      const kind = rebases[counters.rebased] ?? 'skipped';
      counters.rebased += 1;
      if (kind === 'failed') {
        const reason = 'rebase-conflict: resolve by hand';
        return { kind: 'failed', reason, cause: 'rebase-conflict' };
      }
      if (kind === 'changed') return { kind: 'changed', before: 'A', after: 'B' };
      if (kind === 'unchanged') return { kind: 'unchanged', hash: 'A' };
      return { kind: 'skipped', reason: 'up to date' };
    },
    ship: async (_c, s) => {
      shipped.push(structuredClone(s));
      const done: DoneInstruction = {
        action: 'done',
        taskId: s.taskId,
        branch: s.branch,
        worktreePath: s.worktreePath,
        outcome: s.needsHumanAttention ? 'needs-human-attention' : 'approved',
        prUrl: 'https://github.com/o/r/pull/9',
        siblingPrUrls: [],
        iterations: s.iteration,
        developer: s.developer,
        reviews: null,
      };
      return done;
    },
    runVerify: async (o) => {
      counters.narrowFrom.push(o.narrowFrom);
      const exit = verifyExits[counters.verified++] ?? 0;
      const results = o.commands.map((command) => ({
        command,
        exitCode: exit,
        timedOut: false,
        tail: exit === 0 ? 'Tests 4 passed (4)' : 'FAIL x.test.ts\n1 test failed',
        summary: exit === 0 ? 'passed' : 'failed',
        ...(exit === 0 && command === 'pnpm test' ? { testCounts: { passed: 4, failed: 0 } } : {}),
        failures: exit === 0 ? [] : ['x.test.ts'],
      }));
      const status = exit === 0 ? ('passed' as const) : ('failed' as const);
      const failing = exit === 0 ? undefined : results[1];
      return {
        ok: exit === 0,
        results,
        verifications: { build: 'passed', test: status, lint: 'passed', format: 'passed' },
        ...(o.developerClaimed ? { developerClaimed: o.developerClaimed } : {}),
        ...(failing ? { failing } : {}),
      };
    },
    buildDeveloperPrompt: async (o) => {
      counters.devPrompts.push({
        iteration: o.iteration,
        feedback: o.reviewerFeedback,
        resume: o.resumeFeedback,
      });
      return { prompt: `iteration ${o.iteration ?? 1} prompt`, task: o.task };
    },
  };
}

/** Act as the model: answer each instruction like a well-behaved session. */
async function drive(
  d: Partial<NextStepDeps>,
  opts: {
    task?: string;
    devResult?: (i: number) => string;
    reviewResult?: (round: number) => string;
  } = {},
): Promise<{ instructions: Instruction[]; last: Instruction; exitCodes: number[] }> {
  const instructions: Instruction[] = [];
  const exitCodes: number[] = [];
  const task = opts.task ?? 'AISDLC-900';
  let out = await workflowNextStep(ctx, { task, ...{} }, d);
  instructions.push(out.instruction);
  exitCodes.push(out.exitCode);
  for (let guard = 0; guard < 30; guard++) {
    const i = out.instruction;
    if (i.action === 'done' || i.action === 'stop') break;
    const result =
      i.action === 'spawn-developer'
        ? (opts.devResult?.(i.iteration) ?? DEV_JSON)
        : (opts.reviewResult?.(i.round) ?? reviewersJson());
    out = await workflowNextStep(ctx, { task, result }, d);
    instructions.push(out.instruction);
    exitCodes.push(out.exitCode);
  }
  return { instructions, last: instructions[instructions.length - 1], exitCodes };
}

beforeEach(() => {
  h = makeHarness();
  h.runner.on(/^git rev-parse --verify origin\/main/, ok('a'.repeat(40)));
  h.runner.on(/^git show /, fail('fatal: path does not exist'));
  ctx = h.ctx;
  worktree = join(h.root, '.worktrees', 'aisdlc-900');
  mkdirSync(worktree, { recursive: true });
  shipped = [];
  counters = { prepared: 0, finalized: 0, rebased: 0, devPrompts: [], verified: 0, narrowFrom: [] };
});
afterEach(() => h.cleanup());

const persisted = (): NextStepState => readState(ctx.statePath)!;

describe('happy path', () => {
  it('is spawn-developer, spawn-reviewers, done: three calls, one exit-0 each', async () => {
    const { instructions, exitCodes } = await drive(deps());
    expect(instructions.map((i) => i.action)).toEqual([
      'spawn-developer',
      'spawn-reviewers',
      'done',
    ]);
    expect(exitCodes).toEqual([0, 0, 0]);
    const dev = instructions[0];
    if (dev.action !== 'spawn-developer') throw new Error('unreachable');
    expect(dev).toMatchObject({
      agent: 'ai-sdlc:developer',
      iteration: 1,
      promptFile: '/files/developer-prompt-1.md',
      cwd: worktree,
      model: 'sonnet',
    });
    expect(dev.reply).toContain('next-step --task AISDLC-900');
    expect(dev.reply).toContain(`--state ${ctx.statePath}`);
    expect(dev.reply.endsWith('--result -')).toBe(true);
    expect(dev.reply).toContain('/cli/bin/ai-sdlc-pipeline.mjs');

    const rv = instructions[1];
    if (rv.action !== 'spawn-reviewers') throw new Error('unreachable');
    expect(rv.reviewers).toEqual([
      {
        role: 'code-reviewer-codex',
        agent: 'code-reviewer-codex',
        subagentType: 'ai-sdlc:code-reviewer-codex',
        promptFile: '/files/review-r1-code.md',
        bootstrapPrompt: bootstrapPromptFor('/files/review-r1-code.md'),
      },
      {
        role: 'security-reviewer',
        agent: 'security-reviewer',
        subagentType: 'ai-sdlc:security-reviewer',
        promptFile: '/files/review-r1-sec.md',
        bootstrapPrompt: bootstrapPromptFor('/files/review-r1-sec.md'),
        model: 'opus',
      },
    ]);
    const registered = readdirSync(join(process.cwd(), '..', 'ai-sdlc-plugin', 'agents'))
      .filter((f) => f.endsWith('.md'))
      .map((f) => `ai-sdlc:${f.slice(0, -3)}`);
    expect(registered).toContain(dev.agent);
    for (const r of rv.reviewers) expect(registered).toContain(r.subagentType);
    expect(rv.reviewers[0].bootstrapPrompt).toContain('/files/review-r1-code.md');
    expect(rv.reviewers[0]).not.toHaveProperty('promptParts');
    expect(rv.reviewers[0].bootstrapPrompt).not.toMatch(/Diff-binding|nonce/i);
    expect(rv.replyShape).toContain('agentId');

    expect(instructions[2]).toMatchObject({
      action: 'done',
      outcome: 'approved',
      prUrl: 'https://github.com/o/r/pull/9',
    });
    expect(shipped).toHaveLength(1);
    expect(shipped[0].needsHumanAttention).toBe(false);
    expect(shipped[0].developer).toMatchObject(DEV_RETURN);
    expect(persisted()).toMatchObject({ phase: 'done', calls: 3 });
  });

  it('writes the state file atomically and leaves no tmp file behind', async () => {
    await drive(deps());
    expect(existsSync(`${ctx.statePath}.tmp`)).toBe(false);
    expect(persisted().schemaVersion).toBe(1);
  });

  it.each([
    [[], '#1, #2'],
    [[1], '#2'],
  ])(
    'routes an APPROVED verdict to needs-human-attention when criteria lack evidence (%j)',
    async (met, missing) => {
      const devJson = JSON.stringify({ ...DEV_RETURN, acceptanceCriteriaMet: met });
      const { instructions, last } = await drive(deps(), { devResult: () => devJson });
      expect(last).toMatchObject({ action: 'done', outcome: 'needs-human-attention' });
      expect(shipped[0].needsHumanAttention).toBe(true);
      expect(instructions.map((i) => i.action)).toEqual([
        'spawn-developer',
        'spawn-reviewers',
        'done',
      ]);
      expect(counters.rebased).toBe(0);
      expect(h.logs.some((l) => l.includes(`unresolved acceptance criteria ${missing}`))).toBe(
        true,
      );
    },
  );

  it('keeps earlier-round evidence when a resumed task has no developer run', async () => {
    const base = deps();
    const decide = vi.spyOn(resumeDecision, 'decideResumeReview').mockResolvedValue({
      branch: 'unchanged',
      note: 'review-skipped: verdict record present',
      lastHead: 'a'.repeat(40),
      held: [],
    });
    try {
      const { instructions, last } = await drive({
        ...base,
        initTask: async (c, t) => {
          const init = await base.initTask!(c, t);
          if (!init.ok) return init;
          return {
            ...init,
            resumed: true,
            task: makeTask({ acceptanceCriteriaChecked: [true, true] }),
          };
        },
      });
      expect(last).toMatchObject({ action: 'done', outcome: 'approved' });
      expect(instructions.map((i) => i.action)).toEqual(['spawn-reviewers', 'done']);
      expect(shipped[0].developer?.acceptanceCriteriaMet).toEqual([1, 2]);
      expect(shipped[0].needsHumanAttention).toBe(false);
    } finally {
      decide.mockRestore();
    }
  });

  it('retains acceptance evidence reported in an earlier developer round', async () => {
    const { last } = await drive(deps({ approvals: [false, true] }), {
      devResult: (i) =>
        JSON.stringify({
          ...DEV_RETURN,
          acceptanceCriteriaMet: i === 1 ? [1] : [2],
        }),
    });
    expect(last).toMatchObject({ action: 'done', outcome: 'approved' });
    expect(shipped[0].developer?.acceptanceCriteriaMet).toEqual([1, 2]);
    expect(shipped[0].needsHumanAttention).toBe(false);
  });

  it('goes straight to ship when the review has nothing to spawn', async () => {
    const { instructions } = await drive(
      deps({
        prepare: async (_c, _s, round) => ({
          kind: 'nothing-to-spawn',
          review: { ...reviewRound(round), spawned: [] },
          classifierLine: 'Classifier decision: []',
          verdicts: [],
        }),
      }),
    );
    expect(instructions.map((i) => i.action)).toEqual(['spawn-developer', 'done']);
    expect(shipped[0].verdict?.decision).toBe('APPROVED');
    expect(shipped[0].classifierLine).toBe('Classifier decision: []');
  });

  it('iterates a resumed round whose only approval leaves a required reviewer uncovered (AISDLC-1197)', async () => {
    h.runner.on(/^git -c core\.quotePath=false diff --name-only -z /, {
      code: 0,
      stdout: 'src/a.ts\0',
      stderr: '',
    });
    const base = deps();
    const { instructions } = await drive({
      ...base,
      prepareReview: async (c, s, round, o) => {
        if (round > 1) return base.prepareReview!(c, s, round, o);
        return {
          kind: 'nothing-to-spawn',
          review: { ...reviewRound(round), spawned: [] },
          classifierLine: 'Classifier decision: []',
          verdicts: [
            {
              agentId: 'correctness-reviewer',
              harness: 'claude-code',
              approved: true,
              findings: [],
            },
          ],
        };
      },
    });
    expect(instructions.map((i) => i.action).slice(0, 2)).toEqual([
      'spawn-developer',
      'spawn-developer',
    ]);
    expect(counters.devPrompts[0].feedback).toContain('security-reviewer');
  });

  it('gives the first developer after a skipped resume the resume feedback (AISDLC-1715)', async () => {
    const base = deps({ approvals: [false, true] });
    const decide = vi.spyOn(resumeDecision, 'decideResumeReview').mockResolvedValue({
      branch: 'unchanged',
      note: 'review-skipped: verdict record present',
      lastHead: 'a'.repeat(40),
      held: [],
    });
    try {
      await drive({
        ...base,
        initTask: async (c, t) => ({
          ...(await base.initTask!(c, t)),
          ok: true as const,
          resumed: true,
          resume: { resumeFeedback: 'close the hole', resumePrNumber: 7 },
        }),
      } as Partial<NextStepDeps>);
    } finally {
      decide.mockRestore();
    }
    expect(counters.devPrompts[0].resume).toBe('close the hole');
  });

  it('lists the part paths in order on a spawn-reviewers instruction (AISDLC-1589)', async () => {
    const parts = [
      '/files/review-r1-code.part-1-of-3.md',
      '/files/review-r1-code.part-2-of-3.md',
      '/files/review-r1-code.part-3-of-3.md',
    ];
    const base = deps();
    const { instructions } = await drive({
      ...base,
      prepareReview: async (_c, _s, round) => {
        const review = reviewRound(round);
        review.spawned = [{ ...review.spawned[0], promptFile: parts[0], promptParts: parts }];
        return { kind: 'spawn', review, classifierLine: 'Classifier decision: [x]' };
      },
    });
    const rv = instructions[1];
    if (rv.action !== 'spawn-reviewers') throw new Error('unreachable');
    expect(rv.reviewers[0].promptParts).toEqual(parts);
    const boot = rv.reviewers[0].bootstrapPrompt;
    expect(boot).toBe(bootstrapPromptFor(parts[0], parts));
    expect(boot.indexOf(parts[0])).toBeLessThan(boot.indexOf(parts[1]));
    expect(boot.indexOf(parts[1])).toBeLessThan(boot.indexOf(parts[2]));
  });

  it('accepts a developer envelope wrapped in prose and a code fence', async () => {
    const wrapped = `All done!\n\`\`\`json\n${DEV_JSON}\n\`\`\`\nThanks.`;
    const { last } = await drive(deps(), { devResult: () => wrapped });
    expect(last.action).toBe('done');
  });
});

describe('refusals before any state exists', () => {
  it('refuses a CCR sandbox with the supported alternatives and writes no state', async () => {
    ctx = { ...ctx, env: { CLAUDE_CODE_ENV: 'ccr' } };
    const out = await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    expect(out.exitCode).toBe(1);
    expect(out.instruction).toMatchObject({ action: 'stop', outcome: 'aborted', prUrl: null });
    expect(out.instruction.action === 'stop' && out.instruction.reason).toContain(
      'mcp__backlog__task_create',
    );
    expect(existsSync(ctx.statePath)).toBe(false);
  });

  it('lets the CCR override through', async () => {
    ctx = { ...ctx, env: { CLAUDE_CODE_ENV: 'ccr', AI_SDLC_SKIP_CCR_GUARD: '1' } };
    const out = await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    expect(out.instruction.action).toBe('spawn-developer');
  });

  it('rejects an argument that matches no accepted form', async () => {
    const out = await workflowNextStep(ctx, { task: 'not a task' }, deps());
    expect(out.exitCode).toBe(1);
    expect(out.instruction.action === 'stop' && out.instruction.reason).toContain('Accepted forms');
    expect(existsSync(ctx.statePath)).toBe(false);
  });

  it('stops with the reason when init refuses (validation, preflight, hooks, ...)', async () => {
    const out = await workflowNextStep(
      ctx,
      { task: 'AISDLC-900' },
      {
        ...deps(),
        initTask: async () => ({ ok: false, reason: 'dependency preflight failed for AISDLC-900' }),
      },
    );
    expect(out).toMatchObject({ exitCode: 1 });
    expect(out.instruction.action === 'stop' && out.instruction.reason).toContain('preflight');
    expect(existsSync(ctx.statePath)).toBe(false);
  });

  it('routes a GitHub issue straight to the composite and never creates state', async () => {
    const done: DoneInstruction = {
      action: 'done',
      taskId: 'gh-issue-612',
      branch: 'b',
      worktreePath: 'w',
      outcome: 'approved',
      prUrl: 'https://github.com/o/r/pull/612',
      siblingPrUrls: [],
      iterations: 1,
      developer: null,
      reviews: null,
    };
    h.present.add(join(h.root, 'dogfood', 'dist', 'dispatch-from-issue.js'));
    for (const arg of ['gh:612', '#612', '612']) {
      let asked = 0;
      const out = await workflowNextStep(
        ctx,
        { task: arg },
        {
          ...deps(),
          ghIssue: {
            claudeOnPath: async () => true,
            fetchSpec: async () => ({
              spec: makeTask({ id: 'gh-issue-612' }),
              issueNumber: 612,
              authorAssociation: 'OWNER',
            }),
            execute: async () => {
              asked += 1;
              return {
                taskId: 'gh-issue-612',
                branch: 'b',
                worktreePath: 'w',
                outcome: 'approved',
                prUrl: done.prUrl,
                siblingPrUrls: [],
                iterations: 1,
                finalVerdict: null,
              };
            },
          },
        },
      );
      expect(out.instruction).toMatchObject({ action: 'done', prUrl: done.prUrl });
      expect(asked).toBe(1);
    }
    expect(existsSync(ctx.statePath)).toBe(false);
  });
});

describe('resuming and idempotence', () => {
  it('re-emits the pending developer instruction when called without a result', async () => {
    const first = await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    const again = await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    const empty = await workflowNextStep(ctx, { task: 'AISDLC-900', result: '  \n' }, deps());
    expect(again.instruction).toEqual(first.instruction);
    expect(empty.instruction).toEqual(first.instruction);
    expect(counters.prepared).toBe(0);
  });

  it('re-emits the pending reviewer instruction without re-running review-prepare', async () => {
    const first = await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    expect(first.instruction.action).toBe('spawn-developer');
    const rv = await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, deps());
    const again = await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    expect(again.instruction).toEqual(rv.instruction);
    expect(counters.prepared).toBe(1);
  });

  it('replays the stored terminal instruction for a finished run', async () => {
    const { last } = await drive(deps());
    const replay = await workflowNextStep(ctx, { task: 'AISDLC-900', result: 'ignored' }, deps());
    expect(replay.instruction).toEqual(last);
    expect(shipped).toHaveLength(1);
  });

  it('refuses a state file that belongs to another task and leaves it untouched', async () => {
    await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    const before = readFileSync(ctx.statePath, 'utf8');
    const out = await workflowNextStep(ctx, { task: 'AISDLC-901', result: DEV_JSON }, deps());
    expect(out.exitCode).toBe(1);
    expect(out.instruction.action === 'stop' && out.instruction.reason).toContain(
      'belongs to AISDLC-900',
    );
    // The calls counter ticked in memory only; the file on disk is unchanged.
    expect(readFileSync(ctx.statePath, 'utf8')).toBe(before);
  });

  it('matches the task case-insensitively', async () => {
    await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    const out = await workflowNextStep(ctx, { task: 'aisdlc-900', result: DEV_JSON }, deps());
    expect(out.instruction.action).toBe('spawn-reviewers');
  });

  it('rejects an unsupported state schema', () => {
    mkdirSync(dirname(ctx.statePath), { recursive: true });
    writeFileSync(ctx.statePath, JSON.stringify({ schemaVersion: 99 }));
    expect(() => readState(ctx.statePath)).toThrow(/unsupported next-step state schema/);
  });

  it('round-trips state through writeState/readState', () => {
    const s = { schemaVersion: 1, taskId: 'X-1' } as unknown as NextStepState;
    writeState(join(h.root, 'nested', 'dir', 's.json'), s);
    expect(readState(join(h.root, 'nested', 'dir', 's.json'))).toEqual(s);
    expect(readState(join(h.root, 'absent.json'))).toBeNull();
  });
});

describe('machine verification (AISDLC-1086)', () => {
  beforeEach(() => writeDemoTaskFile(worktree));

  it('routes a red run into a fix round and logs a developer-honesty event', async () => {
    const { instructions, last } = await drive(deps({ verifyExits: [1, 0] }));
    const actions = instructions.map((i) => i.action);
    expect(actions).toEqual(['spawn-developer', 'spawn-developer', 'spawn-reviewers', 'done']);
    expect(counters.prepared).toBe(1);
    expect(counters.devPrompts).toHaveLength(1);
    expect(counters.devPrompts[0]!.resume).toContain('1 test failed');
    expect(counters.devPrompts[0]!.resume).toContain('exited 1');
    const log = readFileSync(join(h.root, '.ai-sdlc', 'usage', 'developer-honesty.jsonl'), 'utf8');
    expect(log).toContain('"event":"developer-honesty"');
    expect(last.action).toBe('done');
  });

  it('narrows only rounds after the first verify run (AISDLC-1188)', async () => {
    await drive(deps({ verifyExits: [1, 0] }));
    expect(counters.narrowFrom[0]).toBeUndefined();
    expect(counters.narrowFrom[1]).toMatch(/verify-runs[\\/].+\.json$/);
  });

  it('writes the machine result over the claim and its summaries into the state', async () => {
    await drive(deps({ verifyExits: [0] }));
    expect(shipped[0]!.developer?.verificationSummaries?.test).toBe('passed (4 passed)');
    expect(shipped[0]!.developer?.verifications.test).toBe('passed');
  });

  it('lets a developer claim of failed through: the verify run decides', async () => {
    const claim = JSON.stringify({
      ...DEV_RETURN,
      verifications: { ...DEV_RETURN.verifications, test: 'failed' },
    });
    const { last } = await drive(deps(), { devResult: () => claim });
    expect(last.action).toBe('done');
    expect(shipped[0]!.developer?.verifications.test).toBe('passed');
  });

  it('accepts a return with no verifications at all', async () => {
    const { verifications, ...rest } = DEV_RETURN;
    void verifications;
    const { last } = await drive(deps(), { devResult: () => JSON.stringify(rest) });
    expect(last.action).toBe('done');
  });

  it('stops as developer-failed when the run stays red past the round cap', async () => {
    const { last } = await drive(deps({ verifyExits: [1, 1, 1, 1] }));
    expect(last).toMatchObject({ action: 'stop', outcome: 'developer-failed' });
    expect(counters.prepared).toBe(0);
  });
});

describe('red on main (AISDLC-1751)', () => {
  beforeEach(() => writeDemoTaskFile(worktree));

  it('parks without a fix round and records what failed', async () => {
    const { instructions, last } = await drive({
      ...deps({ verifyExits: [1] }),
      redMain: async () => ({ command: 'pnpm test', items: ['x.test.ts > a'], mainSha: 'abc' }),
    });
    expect(instructions.map((i) => i.action)).toEqual(['spawn-developer', 'stop']);
    expect(last).toMatchObject({ action: 'stop', cause: 'waiting-for-main' });
    expect(last.action === 'stop' && last.reason).toContain('waiting for main');
    expect(counters.devPrompts).toEqual([]);
    expect(persisted().verifyRounds).toBeUndefined();
    const record = join(h.root, '.ai-sdlc', 'dispatch', 'red-main', 'AISDLC-900.json');
    expect(JSON.parse(readFileSync(record, 'utf8'))).toMatchObject({ mainSha: 'abc' });
  });

  it('spends a fix round as before when the failure is not red on main', async () => {
    const { instructions } = await drive({
      ...deps({ verifyExits: [1, 0] }),
      redMain: async () => null,
    });
    expect(instructions.map((i) => i.action).slice(0, 2)).toEqual([
      'spawn-developer',
      'spawn-developer',
    ]);
  });
});

describe('a refused verify slot wait (AISDLC-1769)', () => {
  beforeEach(() => writeDemoTaskFile(worktree));

  it('stops as retryable, without a fix round or a look at main', async () => {
    const { instructions, last } = await drive({
      ...deps(),
      runVerify: async () => ({
        ok: false,
        results: [],
        verifications: { build: 'skipped', test: 'skipped', lint: 'skipped', format: 'skipped' },
        refused: { reason: 'held by: slot-0 pid 7; the suite was not started (retryable)' },
      }),
      redMain: async () => {
        throw new Error('not asked');
      },
    });
    expect(instructions.map((i) => i.action)).toEqual(['spawn-developer', 'stop']);
    expect(last).toMatchObject({ action: 'stop', cause: 'verify-slot-refused' });
    expect(last.action === 'stop' && last.reason).toContain('slot-0 pid 7');
    expect(persisted().verifyRounds).toBeUndefined();
    expect(counters.devPrompts).toEqual([]);
  });

  it('stops the same way when the run on main is refused', async () => {
    const { instructions, last } = await drive({
      ...deps({ verifyExits: [1] }),
      redMain: async () => ({ refused: 'held by: slot-0 pid 7 (retryable)' }),
    });
    expect(instructions.map((i) => i.action)).toEqual(['spawn-developer', 'stop']);
    expect(last).toMatchObject({ action: 'stop', cause: 'verify-slot-refused' });
    expect(persisted().verifyRounds).toBeUndefined();
    expect(counters.devPrompts).toEqual([]);
  });
});

describe('developer failures roll back and stop', () => {
  beforeEach(() => {
    writeDemoTaskFile(worktree);
    writeFileSync(join(worktree, '.active-task'), 'AISDLC-900\n');
  });

  it('reverts the task status, keeps the worktree, drops the sentinel and never reviews', async () => {
    const failed = JSON.stringify({ ...DEV_RETURN, commitSha: null, notes: 'could not do it' });
    const { last, exitCodes } = await drive(deps(), { devResult: () => failed });
    expect(last).toMatchObject({ action: 'stop', outcome: 'developer-failed', prUrl: null });
    expect(exitCodes.at(-1)).toBe(1);
    expect(last.action === 'stop' && last.reason).toMatch(
      /null commitSha[\s\S]*Worktree preserved at .*aisdlc-900/,
    );
    expect(last.action === 'stop' && last.reason).toContain('/ai-sdlc cleanup AISDLC-900');
    expect(
      readFileSync(join(worktree, 'backlog', 'tasks', 'aisdlc-900 - demo-task.md'), 'utf8'),
    ).toContain('status: To Do');
    expect(existsSync(join(worktree, '.active-task'))).toBe(false);
    expect(existsSync(worktree)).toBe(true);
    expect(counters.prepared).toBe(0);
    expect(persisted().phase).toBe('aborted');
  });

  it('flags non-JSON prose as a contract violation', async () => {
    const { last } = await drive(deps(), { devResult: () => 'I finished the task, all green!' });
    expect(last).toMatchObject({ action: 'stop', outcome: 'developer-json-contract-violated' });
  });
});

describe('incremental review state (AISDLC-725)', () => {
  it('records every round whatever the verdict and the developer response, so round two can be a delta', async () => {
    mkdirSync(join(worktree, '.git'), { recursive: true });
    const roundPlan = (round: number) => ({
      round,
      mode: 'full' as const,
      reason: 'first-round' as const,
      baseSha: null,
      headSha: 'a'.repeat(40),
      deltaSize: 0,
      contentHash: 'b'.repeat(64),
      headBlobHash: 'c'.repeat(64),
      prior: null,
      deltaReviewers: [],
    });
    await drive(
      deps({
        approvals: [false, true],
        prepare: async (_c, _s, round) => ({
          kind: 'spawn',
          review: { ...reviewRound(round), roundPlan: roundPlan(round) },
          classifierLine: 'x',
        }),
      }),
    );
    const state = loadReviewState('AISDLC-900', worktree);
    expect(state.rounds.map((r) => [r.round, r.approved])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(state.responses.map((r) => r.round)).toEqual([1]);
  });
});

describe('iteration (Step 9) and the human-attention cap', () => {
  it('sends reviewer findings back to the developer, then ships once approved', async () => {
    const { instructions, last } = await drive(deps({ approvals: [false, true] }));
    expect(instructions.map((i) => i.action)).toEqual([
      'spawn-developer',
      'spawn-reviewers',
      'spawn-developer',
      'spawn-reviewers',
      'done',
    ]);
    const second = instructions[2];
    expect(second.action === 'spawn-developer' && second.iteration).toBe(2);
    expect(second.action === 'spawn-developer' && second.promptFile).toMatch(
      /developer-prompt-2\.md$/,
    );
    expect(readFileSync(join(ctx.filesDir, 'developer-prompt-2.md'), 'utf8')).toBe(
      'iteration 2 prompt',
    );
    expect(counters.devPrompts[0].iteration).toBe(2);
    expect(counters.devPrompts[0].feedback).toContain('fix me');
    expect(last).toMatchObject({ action: 'done', outcome: 'approved', iterations: 2 });
    expect(counters.rebased).toBe(1);
  });

  it('turns a developer round over its budget into an iterate-needed note and reuses the worktree (AISDLC-1219)', async () => {
    let t = Date.parse('2026-10-09T12:00:00.000Z');
    ctx.now = () => new Date(t);
    const d = deps();
    let out = await workflowNextStep(ctx, { task: 'AISDLC-900' }, d);
    expect(out.instruction.action).toBe('spawn-developer');
    t += 50 * 60_000;
    out = await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, d);
    expect(out.instruction).toMatchObject({
      action: 'spawn-developer',
      iteration: 2,
      cwd: worktree,
    });
    expect(counters.devPrompts[0].feedback).toContain('iterate-needed');
    expect(counters.devPrompts[0].feedback).toContain('50 minutes');
    expect(counters.devPrompts[0].feedback).toContain(worktree);
    expect(counters.prepared).toBe(0);
    t += 5 * 60_000;
    out = await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, d);
    expect(out.instruction.action).toBe('spawn-reviewers');
  });

  it('counts an over-budget round as a loop pass, so the next rejection ships flagged', async () => {
    let t = Date.parse('2026-10-09T12:00:00.000Z');
    ctx.now = () => new Date(t);
    const d = deps({ approvals: [false] });
    await workflowNextStep(ctx, { task: 'AISDLC-900' }, d);
    t += 50 * 60_000;
    await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, d);
    await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, d);
    const out = await workflowNextStep(
      ctx,
      { task: 'AISDLC-900', result: reviewersJson(false) },
      d,
    );
    expect(out.instruction).toMatchObject({ action: 'done', outcome: 'needs-human-attention' });
  });

  it('keeps the claim heartbeat fresh while a long step runs (AISDLC-1592)', async () => {
    const inflight = join(ctx.workDir, '.ai-sdlc', 'dispatch', 'inflight');
    mkdirSync(inflight, { recursive: true });
    const claim = join(inflight, 'aisdlc-900.state.json');
    writeFileSync(claim, '{}');
    const beat = (): string =>
      (JSON.parse(readFileSync(claim, 'utf8')) as { lastHeartbeat: string }).lastHeartbeat;
    await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    let during = '';
    const base = deps();
    vi.useFakeTimers();
    try {
      await workflowNextStep(
        ctx,
        { task: 'AISDLC-900', result: DEV_JSON },
        {
          ...base,
          prepareReview: async (c, state, round) => {
            ctx.now = () => new Date('2026-10-09T13:00:00.000Z');
            vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
            during = beat();
            return base.prepareReview!(c, state, round);
          },
        },
      );
    } finally {
      vi.useRealTimers();
    }
    expect(during).toBe('2026-10-09T13:00:00.000Z');
  });

  it('reads the budget from the environment, falling back to the default', () => {
    expect(developerBudgetMinutes({ AI_SDLC_DEVELOPER_BUDGET_MINUTES: '5' })).toBe(5);
    expect(developerBudgetMinutes({ AI_SDLC_DEVELOPER_BUDGET_MINUTES: 'x' })).toBe(
      DEFAULT_DEVELOPER_BUDGET_MINUTES,
    );
    expect(developerBudgetMinutes({})).toBe(DEFAULT_DEVELOPER_BUDGET_MINUTES);
  });

  it('opens the PR for a human after two failed passes instead of aborting', async () => {
    const { instructions, last } = await drive(deps({ approvals: [false, false] }));
    expect(instructions.map((i) => i.action)).toEqual([
      'spawn-developer',
      'spawn-reviewers',
      'spawn-developer',
      'spawn-reviewers',
      'done',
    ]);
    expect(last).toMatchObject({ action: 'done', outcome: 'needs-human-attention', iterations: 2 });
    expect(shipped[0].needsHumanAttention).toBe(true);
    // The cap path skips the pre-sign rebase (the human handles it).
    expect(counters.rebased).toBe(0);
  });
});

describe('lease-push preflight before Step 10.5 (AISDLC-798)', () => {
  const refusal = (blocking: boolean) => ({
    status: 'refused' as const,
    blocking,
    failing: [{ condition: 'board-claim', found: 'f', expected: 'e', fix: 'x' }],
    message: 'lease-push preflight: board-claim unmet',
  });

  it('stops a dispatch-managed run before any rebase or signing', async () => {
    const { last, exitCodes } = await drive({ ...deps(), leasePreflight: () => refusal(true) });
    expect(last).toMatchObject({ action: 'stop', outcome: 'aborted' });
    expect(last.action === 'stop' && last.reason).toContain('board-claim unmet');
    expect(exitCodes.at(-1)).toBe(1);
    expect(counters.rebased).toBe(0);
    expect(shipped).toHaveLength(0);
  });

  it('only warns for a hand-run session and ships', async () => {
    const { last } = await drive({ ...deps(), leasePreflight: () => refusal(false) });
    expect(last.action).toBe('done');
    expect(counters.rebased).toBe(1);
  });
});

describe('pre-sign rebase (Step 10.5)', () => {
  it('re-reviews exactly once when the rebase changed the content', async () => {
    const { instructions, last } = await drive(deps({ rebases: ['changed', 'changed'] }));
    expect(instructions.map((i) => i.action)).toEqual([
      'spawn-developer',
      'spawn-reviewers',
      'spawn-reviewers',
      'done',
    ]);
    const round2 = instructions[2];
    expect(round2.action === 'spawn-reviewers' && round2.round).toBe(2);
    expect(last.action).toBe('done');
    // The second approval does not rebase again: no loop.
    expect(counters.rebased).toBe(1);
    expect(counters.prepared).toBe(2);
  });

  it('reuses the approval when the content is unchanged', async () => {
    const { instructions } = await drive(deps({ rebases: ['unchanged'] }));
    expect(instructions.map((i) => i.action)).toEqual([
      'spawn-developer',
      'spawn-reviewers',
      'done',
    ]);
  });

  it('stops without shipping on a rebase conflict (never auto-resolved)', async () => {
    const { last, exitCodes } = await drive(deps({ rebases: ['failed'] }));
    expect(last).toMatchObject({ action: 'stop', outcome: 'aborted' });
    expect(last.action === 'stop' && last.reason).toContain('rebase-conflict');
    // AISDLC-1998: the executor records the cause in the failure record's own field.
    expect(last.action === 'stop' && last.cause).toBe('rebase-conflict');
    expect(exitCodes.at(-1)).toBe(1);
    expect(shipped).toHaveLength(0);
  });

  it('a re-review that requests changes falls into the normal iteration', async () => {
    const { instructions, last } = await drive(
      deps({ approvals: [true, false, true], rebases: ['changed', 'skipped'] }),
    );
    expect(instructions.map((i) => i.action)).toEqual([
      'spawn-developer',
      'spawn-reviewers',
      'spawn-reviewers',
      'spawn-developer',
      'spawn-reviewers',
      'done',
    ]);
    expect(last).toMatchObject({ action: 'done', iterations: 2 });
  });
});

describe('a fixable reviewer report asks for a corrected report instead of failing (fix-report)', () => {
  async function toReviewers(d: Partial<NextStepDeps>): Promise<void> {
    await workflowNextStep(ctx, { task: 'AISDLC-900' }, d);
    const rv = await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, d);
    expect(rv.instruction.action).toBe('spawn-reviewers');
  }

  it('asks again when the report is not JSON, without respawning or advancing', async () => {
    const d = deps();
    await toReviewers(d);
    const out = await workflowNextStep(ctx, { task: 'AISDLC-900', result: 'looks good to me' }, d);
    expect(out.exitCode).toBe(0);
    expect(out.instruction).toMatchObject({ action: 'fix-report', round: 1 });
    expect(out.instruction.action === 'fix-report' && out.instruction.reason).toContain(
      'not valid JSON',
    );
    expect(out.instruction.action === 'fix-report' && out.instruction.replyShape).toContain(
      'agentId',
    );
    expect(counters.finalized).toBe(0);
    expect(counters.prepared).toBe(1);
    expect(persisted()).toMatchObject({ phase: 'awaiting-reviewers', reportRetries: 1 });
    // A corrected report completes the run and clears the retry counter.
    const ok = await workflowNextStep(ctx, { task: 'AISDLC-900', result: reviewersJson() }, d);
    expect(ok.instruction.action).toBe('done');
    expect(persisted().reportRetries).toBeUndefined();
  });

  it('asks again when finalize reports a recoverable slip (e.g. a missing agent id)', async () => {
    let calls = 0;
    const d = {
      ...deps(),
      finalizeReview: async () =>
        calls++ === 0
          ? {
              ok: false as const,
              recoverable: true,
              reason: 'no harness agent id for security-reviewer',
            }
          : { ok: true as const, verdict: verdict(true), warnings: [] },
    };
    await toReviewers(d);
    const first = await workflowNextStep(ctx, { task: 'AISDLC-900', result: reviewersJson() }, d);
    expect(first.instruction).toMatchObject({
      action: 'fix-report',
      reason: expect.stringContaining('agent id'),
    });
    const second = await workflowNextStep(ctx, { task: 'AISDLC-900', result: reviewersJson() }, d);
    expect(second.instruction.action).toBe('done');
  });

  it('re-emits the fix-report when called without a result', async () => {
    const d = deps();
    await toReviewers(d);
    const first = await workflowNextStep(ctx, { task: 'AISDLC-900', result: 'oops' }, d);
    const again = await workflowNextStep(ctx, { task: 'AISDLC-900' }, d);
    expect(again.instruction).toEqual(first.instruction);
  });

  it('gives up after two corrected reports', async () => {
    const d = deps();
    await toReviewers(d);
    expect(
      (await workflowNextStep(ctx, { task: 'AISDLC-900', result: 'bad 1' }, d)).instruction.action,
    ).toBe('fix-report');
    expect(
      (await workflowNextStep(ctx, { task: 'AISDLC-900', result: 'bad 2' }, d)).instruction.action,
    ).toBe('fix-report');
    const third = await workflowNextStep(ctx, { task: 'AISDLC-900', result: 'bad 3' }, d);
    expect(third).toMatchObject({ exitCode: 1 });
    expect(third.instruction.action === 'stop' && third.instruction.reason).toContain(
      'after 2 corrected reports',
    );
    expect(persisted().phase).toBe('aborted');
  });

  describe('a reviewer harness failure is not a verdict (AISDLC-1333)', () => {
    const failedJson = (): string =>
      JSON.stringify({
        reviewers: [
          {
            agent: 'code-reviewer-codex',
            harnessFailed: true,
            reason: 'usage limit reached',
            retryAfter: 'Nov 19th, 2026 12:22 PM',
          },
          { agent: 'security-reviewer', agentId: 'a1', approved: true, findings: [] },
        ],
      });

    it('re-asks for the report without a developer round, then stops naming the reviewer', async () => {
      const d = { ...deps(), finalizeReview };
      await toReviewers(d);
      for (let i = 0; i < 2; i++) {
        const out = await workflowNextStep(ctx, { task: 'AISDLC-900', result: failedJson() }, d);
        expect(out.instruction.action).toBe('fix-report');
        expect(persisted()).toMatchObject({ phase: 'awaiting-reviewers', reportRetries: i + 1 });
        expect(persisted().iteration).toBe(1);
      }
      const third = await workflowNextStep(ctx, { task: 'AISDLC-900', result: failedJson() }, d);
      expect(third.exitCode).toBe(1);
      const reason = third.instruction.action === 'stop' ? third.instruction.reason : '';
      expect(reason).toContain('code-reviewer-codex');
      expect(reason).toContain('codex');
      expect(reason).toContain('usage limit reached');
      expect(reason).toContain('Nov 19th, 2026 12:22 PM');
      expect(reason).toContain('review did not run');
      expect(persisted().iteration).toBe(1);
    });
  });

  describe('a reviewer that leaves out the nonce marker runs again alone (AISDLC-1335)', () => {
    const reviewerOf = (args: string[]): string => args[args.indexOf('--reviewer') + 1];
    const securityOnly = (): string =>
      JSON.stringify({
        reviewers: [{ agent: 'security-reviewer', agentId: 'a9', approved: true, findings: [] }],
      });

    function persistedFiles(): void {
      for (const a of ['code-reviewer-codex', 'security-reviewer']) {
        h.present.add(join(worktree, '.ai-sdlc', 'transcripts', 'aisdlc-900', `${a}.jsonl`));
        h.present.add(join(worktree, '.ai-sdlc', 'verdicts', `${a}-aisdlc-900.json`));
      }
    }

    it('re-spawns only that reviewer with the same prompt file and nonce, then completes', async () => {
      persistedFiles();
      let refusals = 1;
      h.runner.on(
        (_c, args) =>
          !!args[0]?.endsWith('persist-reviewer-artifacts.sh') &&
          reviewerOf(args) === 'security-reviewer' &&
          refusals-- > 0,
        { code: 4, stdout: '', stderr: 'does not contain the nonce marker' },
      );
      const d = { ...deps(), finalizeReview };
      await toReviewers(d);
      const first = persisted().review!;
      const out = await workflowNextStep(ctx, { task: 'AISDLC-900', result: reviewersJson() }, d);
      expect(out.exitCode).toBe(0);
      if (out.instruction.action !== 'spawn-reviewers') throw new Error('expected a re-spawn');
      expect(out.instruction.reviewers.map((r) => r.agent)).toEqual(['security-reviewer']);
      expect(out.instruction.reviewers[0].promptFile).toBe(first.spawned[1].promptFile);
      expect(out.instruction.round).toBe(first.round);
      expect(persisted().review?.nonce).toBe(first.nonce);
      expect(persisted().phase).toBe('awaiting-reviewers');
      const done = await workflowNextStep(ctx, { task: 'AISDLC-900', result: securityOnly() }, d);
      // The round completed: both reviewers are in the aggregate, exactly as with no retry.
      // (This two-reviewer fixture is short of the test-reviewer, so the coverage gate iterates.)
      expect(done.instruction.action).toBe('spawn-developer');
      expect(persisted().verdict?.verdicts.slice(0, 2)).toEqual([
        expect.objectContaining({ agentId: 'code-reviewer-codex', approved: true }),
        expect.objectContaining({ agentId: 'security-reviewer', approved: true }),
      ]);
      expect(persisted().review?.rerun).toBeUndefined();
    });

    it('aborts after the attempt cap naming the reviewer and the count', async () => {
      h.runner.on(
        (_c, args) =>
          !!args[0]?.endsWith('persist-reviewer-artifacts.sh') &&
          reviewerOf(args) === 'security-reviewer',
        { code: 4, stdout: '', stderr: 'does not contain the nonce marker' },
      );
      const d = { ...deps(), finalizeReview };
      await toReviewers(d);
      let out = await workflowNextStep(ctx, { task: 'AISDLC-900', result: reviewersJson() }, d);
      for (let i = 0; i < 2; i++) {
        expect(out.instruction.action).toBe('spawn-reviewers');
        out = await workflowNextStep(ctx, { task: 'AISDLC-900', result: securityOnly() }, d);
      }
      expect(out.exitCode).toBe(1);
      const reason = out.instruction.action === 'stop' ? out.instruction.reason : '';
      expect(reason).toContain('security-reviewer after 2 re-runs');
    });
  });

  it('numbers the round by the recorded round for the instruction, the plan and the developer reply (AISDLC-1335)', async () => {
    mkdirSync(join(worktree, '.git'), { recursive: true });
    const seen: number[] = [];
    const roundPlan = (round: number) => ({
      round,
      mode: 'full' as const,
      reason: 'first-round' as const,
      baseSha: null,
      headSha: 'a'.repeat(40),
      deltaSize: 0,
      contentHash: 'b'.repeat(64),
      headBlobHash: 'c'.repeat(64),
      prior: null,
      deltaReviewers: [],
    });
    // An earlier run left rounds 1 and 2 on disk: the plan names the next round 3, then 4.
    const { instructions } = await drive(
      deps({
        approvals: [false, true],
        prepare: async (_c, _s, round) => {
          seen.push(round);
          const n = round === 1 ? 3 : round;
          return {
            kind: 'spawn',
            review: { ...reviewRound(n), roundPlan: roundPlan(n) },
            classifierLine: 'x',
          };
        },
      }),
    );
    const rounds = instructions.flatMap((i) => (i.action === 'spawn-reviewers' ? [i.round] : []));
    expect(rounds).toEqual([3, 4]);
    expect(seen).toEqual([1, 4]);
    const recorded = loadReviewState('AISDLC-900', worktree);
    expect(recorded.rounds.map((r) => r.round)).toEqual([3, 4]);
    expect(recorded.responses.map((r) => r.round)).toEqual([3]);
  });

  it('a non-recoverable finalize failure still stops the run', async () => {
    const d = {
      ...deps(),
      finalizeReview: async () => ({ ok: false as const, reason: 'persist failed' }),
    };
    await toReviewers(d);
    const out = await workflowNextStep(ctx, { task: 'AISDLC-900', result: reviewersJson() }, d);
    expect(out.instruction).toMatchObject({ action: 'stop', reason: 'persist failed' });
  });
});

describe('failures in the collaborators stop the run', () => {
  it('stops when review-prepare aborts', async () => {
    const { last } = await drive(
      deps({ prepare: async () => ({ kind: 'abort', reason: 'review diff unavailable' }) }),
    );
    expect(last).toMatchObject({
      action: 'stop',
      outcome: 'aborted',
      reason: 'review diff unavailable',
    });
  });

  it.each(['prepareReview', 'finalizeReview'] as const)(
    'a throw from %s still drops the sentinel, reverts status and stops',
    async (which) => {
      const d = {
        ...deps(),
        [which]: async () => {
          throw new Error('boom from ' + which);
        },
      } as NextStepDeps;
      const first = await workflowNextStep(ctx, { task: 'AISDLC-900' }, d);
      expect(first.instruction.action).toBe('spawn-developer');
      let last: Awaited<ReturnType<typeof workflowNextStep>>;
      if (which === 'finalizeReview') {
        const rev = await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, d);
        expect(rev.instruction.action).toBe('spawn-reviewers');
        last = await workflowNextStep(ctx, { task: 'AISDLC-900', result: reviewersJson() }, d);
      } else {
        last = await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, d);
      }
      expect(last.exitCode).toBe(1);
      expect(last.instruction).toMatchObject({ action: 'stop', reason: `boom from ${which}` });
      expect(existsSync(join(worktree, '.active-task'))).toBe(false);
      expect(persisted().phase).toBe('aborted');
    },
  );

  it('stops when review-finalize fails (e.g. no agent id)', async () => {
    const d = {
      ...deps(),
      finalizeReview: async () => ({ ok: false as const, reason: 'no harness agent id' }),
    };
    const { last } = await drive(d);
    expect(last).toMatchObject({ action: 'stop', reason: 'no harness agent id' });
  });

  it('stops when ship stops (push refused, PR creation failed, ...)', async () => {
    const d = {
      ...deps(),
      ship: async (_c: NextStepContext, s: NextStepState) => ({
        action: 'stop' as const,
        taskId: s.taskId,
        outcome: 'aborted' as const,
        reason: 'non-fast-forward push',
        prUrl: null,
      }),
    };
    const { last, exitCodes } = await drive(d);
    expect(last).toMatchObject({ action: 'stop', reason: 'non-fast-forward push' });
    expect(exitCodes.at(-1)).toBe(1);
    expect(persisted().phase).toBe('aborted');
  });

  it('honours the cancel back-channel at a step boundary (AISDLC-481)', async () => {
    const sessions = join(h.root, '.ai-sdlc', 'dispatch', 'sessions');
    mkdirSync(sessions, { recursive: true });
    await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    writeFileSync(join(sessions, 'aisdlc-900.cancel.json'), JSON.stringify({ reason: 'enough' }));
    const out = await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, deps());
    expect(out.exitCode).toBe(1);
    expect(out.instruction.action === 'stop' && out.instruction.reason).toContain('cancelled');
    expect(counters.prepared).toBe(0);
  });

  it('honours a cancel signal that is already there at the first boundary', async () => {
    const sessions = join(h.root, '.ai-sdlc', 'dispatch', 'sessions');
    mkdirSync(sessions, { recursive: true });
    writeFileSync(join(sessions, 'aisdlc-900.cancel.json'), '{}');
    const out = await workflowNextStep(ctx, { task: 'AISDLC-900' }, deps());
    expect(out.instruction).toMatchObject({ action: 'stop' });
  });
});

describe('orchestration budget (AC-2: at most 15 calls plus the agents)', () => {
  it('a normal run costs 3 next-step calls', async () => {
    await drive(deps());
    expect(persisted().calls).toBe(3);
  });

  it('the worst case (two developer passes, post-rebase re-review on each) stays under 15', async () => {
    const { instructions } = await drive(
      deps({ approvals: [true, false, true, true], rebases: ['changed', 'changed', 'changed'] }),
    );
    expect(instructions.at(-1)?.action).toBe('done');
    const calls = persisted().calls;
    // start, dev, review, post-rebase re-review (asks for changes), dev pass 2, review,
    // post-rebase re-review: bounded by 2 developer passes x (1 review + 1 re-review).
    expect(calls).toBe(7);
    expect(calls).toBeLessThanOrEqual(15);
  });
});

describe('extractJson', () => {
  it('returns valid JSON untouched', () => {
    expect(extractJson('  {"a":1}  ')).toBe('{"a":1}');
  });

  it('pulls the outermost object or array out of prose', () => {
    expect(extractJson('here: {"a":{"b":2}} bye')).toBe('{"a":{"b":2}}');
    expect(extractJson('see [1,2] ok')).toBe('[1,2]');
  });

  it('returns text with no JSON unchanged so the caller can report it', () => {
    expect(extractJson('no json here')).toBe('no json here');
    expect(extractJson('{ unterminated')).toBe('{ unterminated');
  });
});

describe('approved-without-reviewers verdict', () => {
  it('is APPROVED with zero findings', () => {
    expect(approvedWithoutReviewers('').decision).toBe('APPROVED');
  });
});

describe('staged review stages (RFC-0052)', () => {
  const plannerRound = (round: number): ReviewRoundState => ({
    ...reviewRound(round),
    spawned: [
      {
        reviewer: 'review-planner',
        agent: 'review-planner',
        harness: 'claude-code',
        leafModel: 'fable',
        promptFile: '/files/planner.md',
      },
    ],
    staged: {
      stage: 'plan',
      seal: 's0',
      plannerAttempt: 1,
      plannerPromptFile: '/files/planner.md',
      plannerModel: 'fable',
      synthModel: 'fable',
      security: reviewRound(round).spawned[1],
    },
  });

  it('asks for the planner with the staged reply shape, then falls back to the three reviewers when a phase refuses', async () => {
    const noStaged: Array<boolean | undefined> = [];
    const d = deps({
      prepare: async (_c, _s, round, opts) => {
        noStaged.push(opts?.noStaged);
        return {
          kind: 'spawn',
          review: opts?.noStaged ? reviewRound(round) : plannerRound(round),
          classifierLine: 'x',
        };
      },
    });
    h.runner.on((_c, a) => a[1] === 'plan', {
      stdout: JSON.stringify({ ok: false, reason: 'integrity-check-failed' }),
      stderr: '',
      code: 0,
    });
    const plannerOut = join(h.root, 'planner-out.txt');
    writeFileSync(plannerOut, '{}', 'utf8');
    const first = await workflowNextStep(ctx, { task: 'AISDLC-900' }, d);
    expect(first.instruction.action).toBe('spawn-developer');
    const planner = await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, d);
    if (planner.instruction.action !== 'spawn-reviewers')
      throw new Error('expected spawn-reviewers');
    expect(planner.instruction.reviewers.map((r) => r.agent)).toEqual(['review-planner']);
    expect(planner.instruction.replyShape).toContain('outputFile');

    const fallback = await workflowNextStep(
      ctx,
      {
        task: 'AISDLC-900',
        result: JSON.stringify({
          reviewers: [{ agent: 'review-planner', agentId: 'p1', outputFile: plannerOut }],
        }),
      },
      d,
    );
    if (fallback.instruction.action !== 'spawn-reviewers')
      throw new Error('expected spawn-reviewers');
    expect(noStaged).toEqual([undefined, true]);
    expect(fallback.instruction.reviewers.map((r) => r.agent)).toEqual([
      'code-reviewer-codex',
      'security-reviewer',
    ]);
    expect(fallback.instruction.replyShape).not.toContain('outputFile');
    expect(persisted().review?.staged).toBeUndefined();
  });

  it('asks again with the staged shape when the planner report has no output file', async () => {
    const d = deps({
      prepare: async (_c, _s, round) => ({
        kind: 'spawn',
        review: plannerRound(round),
        classifierLine: 'x',
      }),
    });
    await workflowNextStep(ctx, { task: 'AISDLC-900' }, d);
    await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, d);
    const fix = await workflowNextStep(
      ctx,
      {
        task: 'AISDLC-900',
        result: JSON.stringify({ reviewers: [{ agent: 'review-planner', agentId: 'p1' }] }),
      },
      d,
    );
    expect(fix.instruction.action).toBe('fix-report');
    if (fix.instruction.action === 'fix-report') {
      expect(fix.instruction.replyShape).toContain('outputFile');
    }
  });
});

describe('ordered developer round on a resume (AISDLC-1053)', () => {
  const manifestPath = (): string =>
    join(h.root, '.ai-sdlc', 'dispatch', 'inflight', 'AISDLC-900.dispatch.json');
  const writeManifest = (developerRound: boolean): void => {
    mkdirSync(dirname(manifestPath()), { recursive: true });
    writeFileSync(
      manifestPath(),
      JSON.stringify({
        schemaVersion: 'v1',
        taskId: 'AISDLC-900',
        branch: 'ai-sdlc/aisdlc-900-demo-task',
        worktree: '.worktrees/aisdlc-900',
        baseSha: 'a'.repeat(40),
        workerKind: 'any',
        dispatchedAt: '2026-10-11T00:00:00.000Z',
        dispatchedBy: 'dispatch',
        spec: { taskFile: 'backlog/tasks/x.md', verifyCommands: [] },
        resume: {
          note: 'add the test',
          resumedAt: '2026-10-11T00:00:00.000Z',
          resumedBy: 'dispatch',
          ...(developerRound ? { developerRound: true } : {}),
        },
      }),
    );
  };
  const resumedDeps = (developerRound: boolean): Partial<NextStepDeps> => ({
    ...deps(),
    initTask: async () => ({
      ok: true,
      branch: 'ai-sdlc/aisdlc-900-demo-task',
      worktreePath: worktree,
      task: makeTask(),
      fromStatus: 'In Progress',
      promptFile: '/files/developer-prompt-1.md',
      resumed: true,
      ...(developerRound ? { developerRound: true } : {}),
    }),
  });
  it('clears the conflict flag with the developer round (AISDLC-1788)', async () => {
    writeManifest(true);
    const m = JSON.parse(readFileSync(manifestPath(), 'utf8')) as { resume: object };
    m.resume = { ...m.resume, resolveConflict: true, rebaseOntoMain: true };
    writeFileSync(manifestPath(), JSON.stringify(m));
    await workflowNextStep(ctx, { task: 'AISDLC-900' }, resumedDeps(true));
    await workflowNextStep(ctx, { task: 'AISDLC-900', result: DEV_JSON }, resumedDeps(true));
    const after = JSON.parse(readFileSync(manifestPath(), 'utf8')) as { resume: object };
    expect(after.resume).not.toHaveProperty('resolveConflict');
    expect(after.resume).not.toHaveProperty('rebaseOntoMain');
  });

  const flag = (): unknown =>
    (JSON.parse(readFileSync(manifestPath(), 'utf8')) as { resume: { developerRound?: boolean } })
      .resume.developerRound;

  it('runs the developer, clears the flag once it has run, then reviews', async () => {
    writeManifest(true);
    const first = await workflowNextStep(ctx, { task: 'AISDLC-900' }, resumedDeps(true));
    expect(first.instruction.action).toBe('spawn-developer');
    expect(persisted().developerRoundPending).toBe(true);
    expect(flag()).toBe(true);

    const second = await workflowNextStep(
      ctx,
      { task: 'AISDLC-900', result: DEV_JSON },
      resumedDeps(true),
    );
    expect(second.instruction.action).toBe('spawn-reviewers');
    expect(flag()).toBeUndefined();
    expect(persisted().developerRoundPending).toBeUndefined();
    expect(persisted().resumeReview).toBeDefined();
  });

  it('without the flag a resume does not set the pending round or touch the manifest', async () => {
    writeManifest(false);
    await workflowNextStep(ctx, { task: 'AISDLC-900' }, resumedDeps(false));
    expect(persisted().developerRoundPending).toBeUndefined();
    expect(flag()).toBeUndefined();
  });
});
