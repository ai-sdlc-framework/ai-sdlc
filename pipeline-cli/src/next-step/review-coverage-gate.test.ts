/**
 * AISDLC-1471: the coverage gate classifies the changed-path list Step 7 read, never a second
 * `git diff` of its own. Real git repositories, so a shadowing local `origin/main` branch and a
 * stale worktree path behave as they do in the field.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultRunner } from '../runtime/exec.js';
import {
  makeHarness,
  makeState,
  makeTask,
  type Harness,
} from '../__test-helpers/next-step-fixtures.js';
import { buildReviewPrompts } from '../steps/07-build-review-prompts.js';
import { computeRequiredReviewers } from '../attestation/review-coverage.js';
import type { ReviewRoundPlan } from '../incremental-review/review-rounds.js';
import {
  aggregateRound,
  attachVerdictRecordDraft,
  describeRequirement,
  enforceReviewerCoverage,
  gateChangedPaths,
} from './review-finalize.js';
import type { NextStepState, ReviewRoundState } from './types.js';

const TWO = ['correctness-reviewer', 'security-reviewer'];

let repo: string;
let h: Harness;

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
}

function commit(path: string, body: string): string {
  const file = join(repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
  git('add', '--', path);
  git('commit', '-q', '-m', `add ${path}`);
  return git('rev-parse', 'HEAD');
}

const fullPlan = (): ReviewRoundPlan => ({
  round: 1,
  mode: 'full',
  reason: 'first-round',
  baseSha: null,
  headSha: '',
  deltaSize: 0,
  deltaDiff: null,
  contentHash: '',
  headBlobHash: '',
  prior: null,
  deltaReviewers: [],
});

/** Step 7 as `prepareReview` runs it: the list it classified and the set it required. */
async function step7(): Promise<{ paths: string[]; headSha: string; required: string[] }> {
  const built = await buildReviewPrompts({
    taskId: 'AISDLC-900',
    task: makeTask(),
    branch: 'feature',
    worktreePath: repo,
    workDir: repo,
    runner: defaultRunner,
    codexAvailable: false,
    recordRouting: false,
    planRound: fullPlan,
  });
  return {
    paths: built.changedFiles,
    headSha: built.headSha ?? '',
    required: computeRequiredReviewers({ changedPaths: built.changedFiles }).required,
  };
}

function roundWith(paths: string[], headSha: string): ReviewRoundState {
  return {
    round: 1,
    spawned: [],
    autoApproved: [],
    headSha,
    reviewedPaths: { headSha, paths, requireThree: false },
    nonce: 'n',
    harnessNote: '',
    classifier: { reviewers: [], confidence: 1, fellOpen: false },
    incremental: {
      reason: 'first-round',
      skip: false,
      deltaOnly: false,
      deltaSize: 0,
      lastReviewedSha: null,
      contentHash: '',
    },
  };
}

/** The ENT-2 shape: correctness + security both approved. */
const ent2Approvals = () =>
  aggregateRound(
    TWO.map((agentId) => ({ agentId, harness: 'claude-code', approved: true, findings: [] })),
    '',
  );

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'aisdlc-1471-'));
  git('init', '-q', '-b', 'feature');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  const c0 = commit('README.md', 'hi\n');
  // The remote-tracking base already holds a workflow change; a local `origin/main` branch at the
  // older commit shadows the short ref `origin/main` and would drag the workflow into the diff.
  const c1 = commit('.github/workflows/ci.yml', 'on: push\n');
  git('update-ref', 'refs/remotes/origin/main', c1);
  git('branch', 'origin/main', c0);
  commit('src/app.ts', 'export const a = 1;\n');
  h = makeHarness({ runner: defaultRunner, workDir: repo });
});

afterEach(() => {
  h.cleanup();
  rmSync(repo, { recursive: true, force: true });
});

describe('coverage gate reuses the Step 7 path list (AISDLC-1471)', () => {
  it('a local branch named origin/main does not change the required set', async () => {
    // The short ref really is shadowed here: it would add the workflow file.
    expect(git('diff', '--name-only', 'origin/main...HEAD')).toContain('.github/workflows/ci.yml');
    const s7 = await step7();
    expect(s7.paths).toEqual(['src/app.ts']);
    expect(s7.required).toEqual(TWO);

    const state: NextStepState = makeState(h.root, {
      worktreePath: repo,
      review: roundWith(s7.paths, s7.headSha),
    });
    const verdict = await ent2Approvals();
    await attachVerdictRecordDraft(h.ctx, state, verdict);
    expect(verdict.verdictRecordDraft?.coverage.required).toEqual(s7.required);
    expect(await enforceReviewerCoverage(h.ctx, state, verdict)).toEqual([]);
    expect(verdict.approved).toBe(true);
  });

  it('recomputes through the Step 7 helper (fully qualified ref) when HEAD moved', async () => {
    const s7 = await step7();
    const state = makeState(h.root, {
      worktreePath: repo,
      review: roundWith(s7.paths, s7.headSha),
    });
    commit('src/b.ts', 'export const b = 2;\n');
    const gate = await gateChangedPaths(h.ctx, state);
    expect(gate.headSha).toBe(git('rev-parse', 'HEAD'));
    expect(gate.paths).toEqual(['src/app.ts', 'src/b.ts']);
    const verdict = await ent2Approvals();
    expect(await enforceReviewerCoverage(h.ctx, state, verdict)).toEqual([]);
  });

  it('a stale worktreePath keeps the reviewed list and the two-reviewer set', async () => {
    const s7 = await step7();
    const state = makeState(h.root, {
      worktreePath: join(repo, 'gone'),
      review: roundWith(s7.paths, s7.headSha),
    });
    const gate = await gateChangedPaths(h.ctx, state);
    expect(gate.paths).toEqual(s7.paths);
    const verdict = await ent2Approvals();
    expect(await enforceReviewerCoverage(h.ctx, state, verdict)).toEqual([]);
    expect(verdict.verdictRecordDraft?.coverage.required).toEqual(s7.required);
  });

  it('with no Step 7 list and an unreadable diff, the refusal names the reason and the paths', async () => {
    const state = makeState(h.root, { worktreePath: join(repo, 'gone'), review: null });
    const verdict = await ent2Approvals();
    const sets = { ran: [] as string[], required: [] as string[], requirement: '' };
    const missing = await enforceReviewerCoverage(h.ctx, state, verdict, sets);
    expect(missing).toEqual(['code-reviewer', 'test-reviewer']);
    expect(sets.requirement).toBe('reason: diff-unavailable; paths: unreadable');
    expect(verdict.summary).toContain('reason: diff-unavailable; paths: unreadable');
    expect(verdict.approved).toBe(false);
  });

  it('a trust-chain refusal names the reason and the paths it classified', async () => {
    const state = makeState(h.root, {
      worktreePath: repo,
      review: roundWith(['.github/workflows/ci.yml', 'src/app.ts'], git('rev-parse', 'HEAD')),
    });
    const verdict = await ent2Approvals();
    await enforceReviewerCoverage(h.ctx, state, verdict);
    expect(verdict.summary).toContain(
      'reason: trust-chain-path; paths: .github/workflows/ci.yml, src/app.ts',
    );
  });
});

describe('gate settings carried from Step 7 (AISDLC-1471, AISDLC-1468)', () => {
  const round = (over: Partial<ReviewRoundState['reviewedPaths'] & object>): ReviewRoundState => {
    const r = roundWith(['src/app.ts'], git('rev-parse', 'HEAD'));
    return { ...r, reviewedPaths: { ...r.reviewedPaths!, ...over } };
  };

  it('requireThree from the reviewed list holds on the saved list and after a HEAD move', async () => {
    const state = makeState(h.root, { worktreePath: repo, review: round({ requireThree: true }) });
    let verdict = await ent2Approvals();
    expect(await enforceReviewerCoverage(h.ctx, state, verdict)).toEqual([
      'code-reviewer',
      'test-reviewer',
    ]);
    commit('src/b.ts', 'export const b = 2;\n');
    expect((await gateChangedPaths(h.ctx, state)).requireThree).toBe(true);
    verdict = await ent2Approvals();
    const sets = { ran: [] as string[], required: [] as string[], requirement: '' };
    await enforceReviewerCoverage(h.ctx, state, verdict, sets);
    expect(sets.requirement).toContain('reason: config:require-three');
  });

  it('uses the securityAlways Step 7 recorded instead of reading the base config again', async () => {
    const docs = (securityAlways: boolean): NextStepState =>
      makeState(h.root, {
        worktreePath: repo,
        review: {
          ...round({ securityAlways }),
          reviewedPaths: {
            headSha: git('rev-parse', 'HEAD'),
            paths: ['docs/readme.md'],
            requireThree: false,
            securityAlways,
          },
        },
      });
    const correctnessOnly = () =>
      aggregateRound(
        [{ agentId: 'correctness-reviewer', harness: 'claude-code', approved: true, findings: [] }],
        '',
      );
    expect(await enforceReviewerCoverage(h.ctx, docs(false), await correctnessOnly())).toEqual([]);
    expect(await enforceReviewerCoverage(h.ctx, docs(true), await correctnessOnly())).toEqual([
      'security-reviewer',
    ]);
  });

  it('without a recorded value, reads securityAlways from the fully qualified base ref', async () => {
    const state = makeState(h.root, { worktreePath: repo, review: round({}) });
    // The base has no review-config.yaml: definitely absent reads as false.
    expect((await gateChangedPaths(h.ctx, state)).securityAlways).toBe(false);
  });
});

describe('describeRequirement', () => {
  it('handles a missing reason, an empty list and a long list', () => {
    expect(describeRequirement({})).toBe('reason: unknown');
    expect(describeRequirement({ reason: 'no-changed-files', paths: [] })).toBe(
      'reason: no-changed-files; paths: none',
    );
    const many = Array.from({ length: 12 }, (_, i) => `f${i}.ts`);
    expect(describeRequirement({ reason: 'x', paths: many })).toBe(
      `reason: x; paths: ${many.slice(0, 10).join(', ')}, ... (12 total)`,
    );
  });
});
