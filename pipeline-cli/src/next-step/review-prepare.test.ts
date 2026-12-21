import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeRequiredReviewers } from '../attestation/review-coverage.js';
import { fail, ok } from '../__test-helpers/fake-runner.js';
import { makeHarness, makeState, type Harness } from '../__test-helpers/next-step-fixtures.js';
import {
  bootstrapPromptFor,
  CLASSIFIER_FAIL_OPEN,
  fallbackLeafModel,
  fetchTrustedComments,
  prepareReview,
  resolveReviewerAgent,
  reviewerHarness,
  selectByClassifier,
  selectForReview,
} from './review-prepare.js';
import {
  TRUST_CHAIN_PATH_PREFIXES,
  checkReviewerKindCoverage,
  requiredReviewerKind,
} from '../../attestation-core/review-scope-core.mjs';
import type { ReviewRoundPlan } from '../incremental-review/review-rounds.js';
import type { NextStepState } from './types.js';
import { aggregateRound, enforceReviewerCoverage } from './review-finalize.js';
import { makeRecord, scriptRecord } from '../__test-helpers/verdict-record-script.js';

// The routing table is read from origin/main; pin it for hermetic tests.
let tableText: string | null = null;
vi.mock('../routing/load-table.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../routing/load-table.js')>();
  return {
    ...real,
    loadRoutingTable: (opts: Parameters<typeof real.loadRoutingTable>[0]) =>
      real.loadRoutingTable({ ...opts, readBaseTable: () => tableText }),
  };
});

const DIFF = 'diff --git a/src/a.ts b/src/a.ts\n+const a = 1;\n';
const NONCE = 'nonce-abc';
const MARKER = '<!-- ai-sdlc:nonce:nonce-abc -->';

let h: Harness;
let state: NextStepState;

/** Script every external command prepareReview issues. */
function script(
  over: {
    classifier?: unknown;
    incremental?: unknown;
    comments?: unknown;
    codex?: boolean;
    diff?: string;
    nonce?: boolean;
  } = {},
): void {
  const r = h.runner;
  r.on(/diff --text/, ok(over.diff ?? DIFF));
  r.on(/diff --numstat/, ok(''));
  r.on(/diff --name-only/, ok('src/a.ts\0'));
  r.on(/^which codex/, over.codex === false ? fail('', 1) : ok('/usr/bin/codex'));
  r.on(
    /cli-classify-pr\.mjs/,
    ok(
      JSON.stringify(
        over.classifier ?? {
          reviewers: ['testing', 'critic', 'security'],
          confidence: 0.9,
          fellOpen: false,
        },
      ),
    ),
  );
  r.on(/gh pr view/, ok(JSON.stringify(over.comments ?? { comments: [] })));
  r.on(/rev-parse HEAD/, ok('headsha\n'));
  r.on(
    /cli-incremental-decide\.mjs/,
    ok(
      JSON.stringify(
        over.incremental ?? {
          skip: false,
          deltaOnly: false,
          reason: 'no-marker',
          lastReviewedSha: null,
          currentContentHash: 'hash1',
          deltaSize: 0,
        },
      ),
    ),
  );
  if (over.nonce === false) {
    r.on(/generate-nonce/, fail('boom', 1));
  } else {
    r.on(/generate-nonce/, ok(`${NONCE}\n`));
    r.on(/nonce-marker/, ok(`${MARKER}\n`));
  }
}

beforeEach(() => {
  tableText = null;
  h = makeHarness();
  state = makeState(h.root, { developer: null });
});
afterEach(() => h.cleanup());

describe('oversized reviewer prompt (AISDLC-1589)', () => {
  it('writes one file with no promptParts for a small diff, and parts for a large one', async () => {
    script();
    const small = await prepareReview(h.ctx, state, 1);
    if (small.kind !== 'spawn') throw new Error('expected spawn');
    for (const s of small.review.spawned) {
      expect(s.promptParts).toBeUndefined();
      expect(s.promptFile).toMatch(/review-r1-[a-z-]+\.md$/);
    }

    h.cleanup();
    h = makeHarness();
    state = makeState(h.root, { developer: null });
    const bigDiff =
      'diff --git a/src/a.ts b/src/a.ts\n' +
      Array.from({ length: 1800 }, (_, i) => `+const v${i} = '${'q'.repeat(60)}';`).join('\n') +
      '\n';
    script({ diff: bigDiff });
    const big = await prepareReview(h.ctx, state, 1);
    if (big.kind !== 'spawn') throw new Error('expected spawn');
    for (const s of big.review.spawned) {
      const parts = s.promptParts!;
      expect(parts.length).toBeGreaterThan(1);
      expect(s.promptFile).toBe(parts[0]);
      expect(
        readFileSync(parts[parts.length - 1], 'utf8')
          .trimEnd()
          .endsWith(MARKER),
      ).toBe(true);
      expect(readFileSync(parts[0], 'utf8')).not.toContain(MARKER);
      const boot = bootstrapPromptFor(s.promptFile, parts);
      parts.forEach((p) => expect(boot).toContain(p));
      expect(boot.indexOf(parts[0])).toBeLessThan(boot.indexOf(parts[1]));
      expect(boot).not.toContain(MARKER);
    }
  });
});

describe('pure helpers', () => {
  it('routes code and test review to the Codex variants unless forced to Claude', () => {
    expect(resolveReviewerAgent('code-reviewer', {})).toBe('code-reviewer-codex');
    expect(resolveReviewerAgent('test-reviewer', {})).toBe('test-reviewer-codex');
    expect(resolveReviewerAgent('security-reviewer', {})).toBe('security-reviewer');
    expect(resolveReviewerAgent('correctness-reviewer', {})).toBe('correctness-reviewer');
    const claude = { AI_SDLC_REVIEWER_HARNESS: 'Claude' };
    expect(resolveReviewerAgent('code-reviewer', claude)).toBe('code-reviewer');
    expect(resolveReviewerAgent('test-reviewer', claude)).toBe('test-reviewer');
  });

  it('records codex only for code/test review when codex is available and not forced off', () => {
    expect(reviewerHarness('code-reviewer', {}, true)).toBe('codex');
    expect(reviewerHarness('code-reviewer', {}, false)).toBe('claude-code');
    expect(reviewerHarness('test-reviewer', { AI_SDLC_REVIEWER_HARNESS: 'claude' }, true)).toBe(
      'claude-code',
    );
    expect(reviewerHarness('security-reviewer', {}, true)).toBe('claude-code');
  });

  it('labels leaf models honestly for agents with no routed model', () => {
    expect(fallbackLeafModel('code-reviewer-codex')).toBe('codex-default');
    expect(fallbackLeafModel('test-reviewer-codex')).toBe('codex-default');
    expect(fallbackLeafModel('correctness-reviewer')).toBe('sonnet');
    expect(fallbackLeafModel('security-reviewer')).toBe('unrouted');
  });

  it('selectByClassifier narrows to the named reviewers and merges testing+critic into correctness', () => {
    const p = (r: string): { reviewer: never } => ({ reviewer: r as never });
    const three = [p('code-reviewer'), p('test-reviewer'), p('security-reviewer')];
    expect(selectByClassifier(three, ['security']).map((x) => x.reviewer)).toEqual([
      'security-reviewer',
    ]);
    expect(selectByClassifier(three, ['testing', 'critic']).map((x) => x.reviewer)).toEqual([
      'code-reviewer',
      'test-reviewer',
    ]);
    expect(selectByClassifier(three, [])).toEqual([]);
    const merged = [p('correctness-reviewer'), p('security-reviewer')];
    expect(selectByClassifier(merged, ['critic']).map((x) => x.reviewer)).toEqual([
      'correctness-reviewer',
    ]);
    expect(selectByClassifier(merged, ['security']).map((x) => x.reviewer)).toEqual([
      'security-reviewer',
    ]);
  });

  it('classifier fail-open selects every reviewer', () => {
    expect(CLASSIFIER_FAIL_OPEN).toMatchObject({ fellOpen: true, confidence: 0 });
    expect(CLASSIFIER_FAIL_OPEN.reviewers).toEqual(['testing', 'critic', 'security']);
  });
});

describe('selectForReview (AISDLC-850, AISDLC-1251)', () => {
  const p = (r: string): { reviewer: never } => ({ reviewer: r as never });
  const three = [p('code-reviewer'), p('test-reviewer'), p('security-reviewer')];
  const all = [
    p('code-reviewer'),
    p('test-reviewer'),
    p('correctness-reviewer'),
    p('security-reviewer'),
  ];
  const req = (paths: string[]): string[] =>
    computeRequiredReviewers({ changedPaths: paths }).required;

  it.each(TRUST_CHAIN_PATH_PREFIXES.map((x) => `${x}file.ts`))(
    'keeps the verifier-required set for trust-chain path %s',
    (path) => {
      const names = selectForReview(three, ['security'], req([path])).map((x) =>
        resolveReviewerAgent(x.reviewer, {}),
      );
      const kind = requiredReviewerKind([path]).kind;
      expect(kind).toBe('three');
      expect(checkReviewerKindCoverage(names, kind).ok).toBe(true);
      expect(names).toContain('test-reviewer-codex');
    },
  );

  it('spawns the coverage-rule set for the AISDLC-506 docs paths (AISDLC-1251, AISDLC-1468)', () => {
    const paths = [
      'backlog/completed/aisdlc-506 - x.md',
      'docs/concepts/zero-trust-untrusted-pr-verification.md',
      'docs/whitepapers/untrusted-contributor-verification.md',
    ];
    const merged = [p('correctness-reviewer'), p('security-reviewer')];
    // DEC-0055: a docs-adjacent diff requires the correctness reviewer alone...
    expect(selectForReview(merged, ['critic'], req(paths)).map((x) => x.reviewer)).toEqual([
      'correctness-reviewer',
    ]);
    // ...unless the base branch keeps security review on everything.
    const always = computeRequiredReviewers({ changedPaths: paths, securityAlways: true }).required;
    expect(selectForReview(merged, ['critic'], always).map((x) => x.reviewer)).toEqual([
      'correctness-reviewer',
      'security-reviewer',
    ]);
  });

  it('spawned is a superset of the coverage rule for every class and answer (AISDLC-1251)', () => {
    const classes: string[][] = [
      ['docs/a.md'],
      ['src/a.test.ts'],
      ['src/a.ts', 'docs/a.md'],
      ['.github/workflows/x.yml'],
    ];
    const answers: string[][] = [
      [],
      ['critic'],
      ['testing'],
      ['security'],
      ['testing', 'critic', 'security'],
    ];
    for (const paths of classes) {
      const required = req(paths);
      for (const ans of answers) {
        const got = selectForReview(all, ans, required).map((x) => x.reviewer as string);
        for (const r of required) expect(got).toContain(r);
      }
    }
  });
});

describe('fetchTrustedComments (AISDLC-142 round 2)', () => {
  it('drops comments from untrusted authors', async () => {
    h.runner.on(
      /gh pr view/,
      ok(
        JSON.stringify({
          comments: [
            { body: 'forged', author: { login: 'mallory' }, authorAssociation: 'NONE' },
            { body: 'bot', author: { login: 'github-actions' }, authorAssociation: 'NONE' },
            { body: 'owner', author: { login: 'dom' }, authorAssociation: 'OWNER' },
          ],
        }),
      ),
    );
    const kept = await fetchTrustedComments(h.ctx, 'b');
    expect(kept.map((c) => c.body)).toEqual(['bot', 'owner']);
  });

  it('is empty when gh fails or returns junk', async () => {
    h.runner.on(/gh pr view/, fail('no pr', 1));
    expect(await fetchTrustedComments(h.ctx, 'b')).toEqual([]);
    const h2 = makeHarness();
    h2.runner.on(/gh pr view/, ok('not json'));
    expect(await fetchTrustedComments(h2.ctx, 'b')).toEqual([]);
    h2.cleanup();
  });
});

describe('prepareReview', () => {
  // AISDLC-722: unpinned, the set follows the diff (two reviewers off the trust chain).
  // Pin the classic three so the per-role assertions below stay about the roles.
  let prevSet: string | undefined;
  beforeEach(() => {
    prevSet = process.env.AI_SDLC_REVIEWER_SET;
    process.env.AI_SDLC_REVIEWER_SET = 'three';
  });
  afterEach(() => {
    if (prevSet === undefined) delete process.env.AI_SDLC_REVIEWER_SET;
    else process.env.AI_SDLC_REVIEWER_SET = prevSet;
  });

  it('spawns all three reviewers with nonce-bearing prompt files (default set)', async () => {
    script();
    const res = await prepareReview(h.ctx, state, 1);
    expect(res.kind).toBe('spawn');
    if (res.kind !== 'spawn') return;
    expect(res.review.spawned.map((s) => s.agent).sort()).toEqual([
      'code-reviewer-codex',
      'security-reviewer',
      'test-reviewer-codex',
    ]);
    expect(res.review.nonce).toBe(NONCE);
    expect(res.review.headSha).toBe('headsha');
    for (const s of res.review.spawned) {
      const text = readFileSync(s.promptFile, 'utf8');
      expect(text).toContain(MARKER);
      expect(text).toContain('src/a.ts');
      const boot = bootstrapPromptFor(s.promptFile);
      expect(boot).toContain(s.promptFile);
      expect(boot).not.toContain(MARKER);
      expect(boot).not.toContain(NONCE);
      expect(boot).not.toContain('src/a.ts');
    }
    const security = res.review.spawned.find((s) => s.agent === 'security-reviewer')!;
    expect(security.harness).toBe('claude-code');
    expect(res.review.spawned.find((s) => s.agent === 'code-reviewer-codex')!.harness).toBe(
      'codex',
    );
    expect(res.classifierLine).toBe(
      'Classifier decision: [testing critic security] (confidence: 0.90)',
    );
    // The nonce is requested once for the whole round, bound to the head sha.
    const nonceCalls = h.runner.calls.filter((c) => c.args.includes('generate-nonce'));
    expect(nonceCalls).toHaveLength(1);
    expect(nonceCalls[0].args).toContain('headsha');
  });

  it('records the operator model override on every leaf', async () => {
    h = makeHarness({ env: { AISDLC_REVIEWER_MODEL: 'my-model' } });
    state = makeState(h.root);
    script();
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    expect(res.review.spawned.every((s) => s.leafModel === 'my-model')).toBe(true);
  });

  it('labels a leaf honestly when the agent has no routed model', async () => {
    script();
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    const byAgent = Object.fromEntries(res.review.spawned.map((s) => [s.agent, s.leafModel]));
    // Codex variants have no routed model: an honest label, never a Claude id that did not run.
    expect(byAgent['code-reviewer-codex']).toBe('codex-default');
    expect(byAgent['test-reviewer-codex']).toBe('codex-default');
    // A routed role never falls back to a fixed placeholder.
    expect(byAgent['security-reviewer']).not.toBe('unrouted');
  });

  it('forces Claude-native agents and notes it when AI_SDLC_REVIEWER_HARNESS=claude', async () => {
    h = makeHarness({ env: { AI_SDLC_REVIEWER_HARNESS: 'claude' } });
    state = makeState(h.root);
    script();
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    expect(res.review.spawned.map((s) => s.agent).sort()).toEqual([
      'code-reviewer',
      'security-reviewer',
      'test-reviewer',
    ]);
    expect(res.review.harnessNote).toMatch(/AI_SDLC_REVIEWER_HARNESS=claude/);
    expect(res.review.spawned.every((s) => s.harness === 'claude-code')).toBe(true);
  });

  it('uses the yaml harness key and reports its source (AISDLC-1003)', async () => {
    tableText = `apiVersion: ai-sdlc.io/v1alpha1
kind: ModelRouting
metadata:
  name: model-routing
spec:
  strength: [haiku, sonnet, opus]
  harness: claude
  cells:
    developer:
      '*': { model: sonnet }
`;
    h = makeHarness();
    state = makeState(h.root);
    script();
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    expect(res.review.spawned.map((s) => s.agent).sort()).toEqual([
      'code-reviewer',
      'security-reviewer',
      'test-reviewer',
    ]);
    expect(res.review.harnessNote).toMatch(/source: yaml/);
  });

  it('the env var overrides the yaml harness key', async () => {
    tableText = `apiVersion: ai-sdlc.io/v1alpha1
kind: ModelRouting
metadata:
  name: model-routing
spec:
  strength: [haiku, sonnet, opus]
  harness: claude
  cells:
    developer:
      '*': { model: sonnet }
`;
    h = makeHarness({ env: { AI_SDLC_REVIEWER_HARNESS: 'codex' } });
    state = makeState(h.root);
    script();
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    expect(res.review.spawned.map((s) => s.agent)).toContain('code-reviewer-codex');
    expect(res.review.harnessNote).toMatch(/source: env/);
  });

  it('delta resume without a trust-chain path overrides the classifier to testing+critic (AISDLC-947)', async () => {
    script();
    state.resumeReview = {
      branch: 'delta',
      note: 'review-delta: correctness-reviewer',
      lastHead: 'b'.repeat(40),
      reviewers: ['correctness-reviewer'],
      deltaPaths: ['docs/a.md'],
    };
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    expect(res.review.spawned.map((s) => s.agent)).not.toContain('security-reviewer');
    expect(res.review.classifier.reviewers).toEqual(['testing', 'critic']);
    expect(res.review.harnessNote).toContain('review-delta: correctness-reviewer');
  });

  it('delta resume touching the trust chain keeps the security reviewer (AISDLC-947)', async () => {
    script({ classifier: { reviewers: ['testing'], confidence: 0.9, fellOpen: false } });
    state.resumeReview = {
      branch: 'delta',
      note: 'review-delta: code-reviewer, test-reviewer, security-reviewer',
      lastHead: 'b'.repeat(40),
      reviewers: ['code-reviewer', 'test-reviewer', 'security-reviewer'],
      deltaPaths: ['.github/workflows/ci.yml'],
    };
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    expect(res.review.spawned.map((s) => s.agent)).toContain('security-reviewer');
  });

  it('spawns the full coverage-rule set whatever the classifier narrows to (AISDLC-1251)', async () => {
    delete process.env.AI_SDLC_REVIEWER_SET;
    script({ classifier: { reviewers: ['security'], confidence: 0.95, fellOpen: false } });
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    expect(res.review.spawned.map((s) => s.agent).sort()).toEqual([
      'correctness-reviewer',
      'security-reviewer',
    ]);
    expect(res.classifierLine).toContain('[security]');
  });

  it('fails open to every reviewer when the classifier errors', async () => {
    // FakeRunner is first-match-wins, so register the failing handler before script().
    h.runner.on(/cli-classify-pr\.mjs/, fail('crash', 2));
    script();
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    expect(res.review.spawned).toHaveLength(3);
    expect(res.review.classifier.fellOpen).toBe(true);
    expect(res.classifierLine).toContain('fellOpen: invocation-failed');
  });

  it('still spawns the coverage-required security reviewer when the classifier selects none (AISDLC-1247)', async () => {
    script({ classifier: { reviewers: [], confidence: 1, fellOpen: false } });
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    // The pinned three set makes the coverage rule require code, test and security.
    expect(res.review.spawned.map((s) => s.agent).sort()).toEqual([
      'code-reviewer-codex',
      'security-reviewer',
      'test-reviewer-codex',
    ]);
  });

  const plan = (over: Partial<ReviewRoundPlan>): ReviewRoundPlan => ({
    round: 2,
    mode: 'full',
    reason: 'first-round',
    baseSha: null,
    headSha: 'headsha',
    deltaSize: 0,
    deltaDiff: null,
    contentHash: 'hash1',
    headBlobHash: 'blob1',
    prior: null,
    deltaReviewers: [],
    ...over,
  });

  it('names the round by the recorded-round plan everywhere, not the in-run counter (AISDLC-1335)', async () => {
    script();
    const res = await prepareReview(h.ctx, state, 1, { planRound: () => plan({ round: 3 }) });
    expect(res.kind).toBe('spawn');
    if (res.kind !== 'spawn') return;
    expect(res.review.round).toBe(3);
    expect(res.review.roundPlan?.round).toBe(3);
    expect(res.review.spawned.every((sp) => sp.promptFile.includes('review-r3-'))).toBe(true);
  });

  it('plans full when the unchanged-content anchor lacks a required reviewer (AISDLC-1196)', async () => {
    script();
    h.runner.on(/ls-remote/, ok('abc\trefs/ai-sdlc/verdicts/headsha\n'));
    const res = await prepareReview(h.ctx, state, 2, {
      planRound: () =>
        plan({ mode: 'skip', reason: 'unchanged', baseSha: 'oldsha', skipRoles: ['code'] }),
    });
    expect(res.kind).toBe('spawn');
  });

  it('plans full when coverage is complete but the head has no verdict ref (AISDLC-1196)', async () => {
    script();
    h.runner.on(/ls-remote/, ok(''));
    const res = await prepareReview(h.ctx, state, 2, {
      planRound: () =>
        plan({
          mode: 'skip',
          reason: 'unchanged',
          baseSha: 'oldsha',
          skipRoles: ['code', 'test', 'security', 'correctness', 'staged'],
        }),
    });
    expect(res.kind).toBe('spawn');
  });

  it('reuses the prior approval (no spawn, no nonce) when the content is unchanged', async () => {
    h.runner.on(/rev-parse HEAD/, ok(`${'a'.repeat(40)}\n`));
    script();
    h.runner.on(/ls-remote/, ok('abc\trefs/ai-sdlc/verdicts/headsha\n'));
    scriptRecord(
      h.runner,
      makeRecord('a'.repeat(40), ['code-reviewer', 'test-reviewer', 'security-reviewer']),
    );
    const res = await prepareReview(h.ctx, state, 2, {
      planRound: () =>
        plan({
          mode: 'skip',
          reason: 'unchanged',
          baseSha: 'oldsha',
          skipRoles: ['code', 'test', 'security', 'correctness', 'staged'],
        }),
    });
    expect(res.kind).toBe('nothing-to-spawn');
    if (res.kind !== 'nothing-to-spawn') return;
    expect(res.verdicts).toHaveLength(3);
    expect(res.verdicts.every((v) => v.approved && v.summary?.includes('oldsha'))).toBe(true);
    expect(res.review.autoApproved).toHaveLength(3);
    expect(h.runner.calls.some((c) => c.args.includes('generate-nonce'))).toBe(false);
  });

  it('does not reuse an approval the head record does not hold (AISDLC-1674)', async () => {
    h.runner.on(/rev-parse HEAD/, ok(`${'a'.repeat(40)}\n`));
    script();
    h.runner.on(/ls-remote/, ok('abc\trefs/ai-sdlc/verdicts/headsha\n'));
    scriptRecord(h.runner, makeRecord('a'.repeat(40), ['correctness-reviewer']));
    const res = await prepareReview(h.ctx, state, 2, {
      planRound: () =>
        plan({
          mode: 'skip',
          reason: 'unchanged',
          baseSha: 'oldsha',
          skipRoles: ['code', 'test', 'security', 'correctness', 'staged'],
        }),
    });
    expect(res.kind).toBe('spawn');
    expect(res.kind === 'spawn' && res.review.autoApproved).toEqual([]);
  });

  it('gives a delta reviewer the delta diff and the later-round section, not the whole-PR wording', async () => {
    script();
    const res = await prepareReview(h.ctx, state, 2, {
      planRound: () =>
        plan({
          mode: 'delta',
          reason: 'delta-only',
          baseSha: 'oldsha',
          deltaSize: 12,
          deltaDiff: 'diff --git a/x b/x\n+DELTA_ONLY_LINE\n',
          deltaReviewers: ['code-reviewer', 'test-reviewer', 'security-reviewer'],
          prior: { round: 1, reviewers: [], developerResponse: null },
        }),
    });
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    const text = readFileSync(res.review.spawned[0].promptFile, 'utf8');
    expect(text).toContain('oldsha');
    expect(text).toContain('DELTA_ONLY_LINE');
    expect(text).not.toContain('const a = 1;');
    expect(text).not.toMatch(/applies to the WHOLE PR/i);
    expect(res.review.incremental.deltaOnly).toBe(true);
    expect(res.review.roundPlan).toMatchObject({ mode: 'delta', baseSha: 'oldsha' });
    expect(res.review.roundPlan).not.toHaveProperty('deltaDiff');
  });

  it('aborts when the review diff is unavailable', async () => {
    script({ diff: '' });
    const res = await prepareReview(h.ctx, state, 1);
    expect(res).toEqual({
      kind: 'abort',
      reason: expect.stringContaining('review diff unavailable'),
    });
  });

  it('aborts when the nonce cannot be generated', async () => {
    script({ nonce: false });
    const res = await prepareReview(h.ctx, state, 1);
    expect(res).toEqual({
      kind: 'abort',
      reason: expect.stringContaining('generate-nonce failed'),
    });
  });

  it('aborts when the nonce marker cannot be rendered', async () => {
    h.runner.on(/nonce-marker/, fail('bad', 1));
    script();
    const res = await prepareReview(h.ctx, state, 1);
    expect(res).toEqual({ kind: 'abort', reason: expect.stringContaining('nonce-marker failed') });
  });

  it('collapses to correctness + security under the merged reviewer set', async () => {
    const prev = process.env.AI_SDLC_REVIEWER_SET;
    process.env.AI_SDLC_REVIEWER_SET = 'code-test-merged';
    try {
      script();
      const res = await prepareReview(h.ctx, state, 1);
      if (res.kind !== 'spawn') throw new Error('expected spawn');
      expect(res.review.spawned.map((s) => s.agent).sort()).toEqual([
        'correctness-reviewer',
        'security-reviewer',
      ]);
    } finally {
      if (prev === undefined) delete process.env.AI_SDLC_REVIEWER_SET;
      else process.env.AI_SDLC_REVIEWER_SET = prev;
    }
  });
  it('derives the two-reviewer set from a diff that touches no trust-chain path (AISDLC-722)', async () => {
    delete process.env.AI_SDLC_REVIEWER_SET;
    script();
    const res = await prepareReview(h.ctx, state, 1);
    if (res.kind !== 'spawn') throw new Error('expected spawn');
    expect(res.review.spawned.map((s) => s.agent).sort()).toEqual([
      'correctness-reviewer',
      'security-reviewer',
    ]);
  });
});

// AISDLC-1468: the ai-sdlc-enterprise deadlock (ENT-1, ENT-8, ENT-46). A test-only diff spawned
// the correctness reviewer alone while the Step 8 gate demanded security-reviewer, so every round
// came back CHANGES_REQUESTED. Prepare and the gate now read one rule.
describe('prepare -> aggregate on a test-only diff (AISDLC-1468)', () => {
  function gitInit(config: string): void {
    writeFileSync(join(h.root, '.ai-sdlc', 'review-config.yaml'), config);
    const g = (...a: string[]) => execFileSync('git', a, { cwd: h.root, stdio: 'ignore' });
    g('init', '-q', '-b', 'main');
    g('add', '-A');
    g('-c', 'user.email=t@e.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'base');
    g('update-ref', 'refs/remotes/origin/main', 'HEAD');
  }

  async function round(config: string): Promise<{ spawned: string[]; missing: string[] }> {
    gitInit(config);
    // AISDLC-1471: Step 7 reads the diff once; the Step 8 gate reuses the list it saved.
    h.runner.on(/diff --name-only -z/, ok('src/a.test.ts\0'));
    script({ classifier: { reviewers: ['testing', 'critic'], confidence: 0.9, fellOpen: false } });
    const res = await prepareReview(h.ctx, state, 1);
    expect(res.kind).toBe('spawn');
    if (res.kind !== 'spawn') return { spawned: [], missing: [] };
    expect(res.review.reviewedPaths).toMatchObject({
      paths: ['src/a.test.ts'],
      requireThree: false,
      securityAlways: config.includes('always'),
    });
    state.review = res.review;
    const spawned = res.review.spawned.map((x) => x.agent);
    // Only the spawned reviewers return, and each approves.
    const verdict = await aggregateRound(
      spawned.map((agentId) => ({ agentId, harness: 'claude-code', approved: true, findings: [] })),
      '',
    );
    const missing = await enforceReviewerCoverage(h.ctx, state, verdict);
    expect(verdict.decision).toBe(missing.length === 0 ? 'APPROVED' : 'CHANGES_REQUESTED');
    return { spawned, missing };
  }

  it('spawns correctness alone and the gate approves it', async () => {
    const r = await round('# no securityReview key\n');
    expect(r.spawned).toEqual(['correctness-reviewer']);
    expect(r.missing).toEqual([]);
  });

  it('spawns security too when the base sets securityReview: always, and the gate approves', async () => {
    const r = await round('securityReview: always\n');
    expect(r.spawned.sort()).toEqual(['correctness-reviewer', 'security-reviewer']);
    expect(r.missing).toEqual([]);
  });
});
