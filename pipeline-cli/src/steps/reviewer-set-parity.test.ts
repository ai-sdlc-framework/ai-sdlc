/**
 * AISDLC-1468: the reviewers Step 7 spawns are exactly the reviewers the coverage gate
 * requires, for every diff class, with and without `securityReview: always` on the base.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  computeRequiredReviewers,
  securityReviewAlwaysAt,
} from '../attestation/review-coverage.js';
import { defaultRunner } from '../runtime/exec.js';
import { FakeRunner, fail, ok } from '../__test-helpers/fake-runner.js';
import { makeHarness, makeState } from '../__test-helpers/next-step-fixtures.js';
import { aggregateRound, enforceReviewerCoverage } from '../next-step/review-finalize.js';
import { cleanupTmpProject, makeTmpProject } from '../__test-helpers/make-task.js';
import type { TaskSpec } from '../types.js';
import { buildReviewPrompts } from './07-build-review-prompts.js';
import { reduceForReviewScope, reviewerSetForDiff } from './reviewer-set.js';

let tmp: string;
const saved: Record<string, string | undefined> = {};
const ENV = ['ARTIFACTS_DIR', 'AI_SDLC_USAGE_DIR', 'AI_SDLC_REVIEWER_SET'] as const;
beforeEach(() => {
  tmp = makeTmpProject();
  for (const k of ENV) saved[k] = process.env[k];
  process.env.ARTIFACTS_DIR = join(tmp, 'arts');
  process.env.AI_SDLC_USAGE_DIR = join(tmp, 'usage');
  delete process.env.AI_SDLC_REVIEWER_SET;
});
afterEach(() => {
  cleanupTmpProject(tmp);
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const task: TaskSpec = {
  id: 'AISDLC-1',
  title: 'demo',
  status: 'In Progress',
  acceptanceCriteria: ['a'],
  acceptanceCriteriaChecked: [false],
  description: 'demo',
  rawBody: '',
  filePath: '',
};

/** A git repo whose `origin/main` carries the review config under test. */
function gitInit(securityAlways: boolean, extra = ''): void {
  writeFileSync(
    join(tmp, '.ai-sdlc', 'review-config.yaml'),
    (securityAlways ? 'securityReview: always\n' : '# no securityReview key\n') + extra,
  );
  const g = (...a: string[]) => execFileSync('git', a, { cwd: tmp, stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  g('add', '-A');
  g('-c', 'user.email=t@e.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'base');
  g('update-ref', 'refs/remotes/origin/main', 'HEAD');
}

const DIFFS: Array<[string, string[]]> = [
  ['trust-chain', ['.github/workflows/ci.yml', 'src/a.ts']],
  ['code', ['src/a.ts']],
  ['test-only', ['src/a.test.ts', 'src/__fixtures__/a.json']],
  ['docs-adjacent', ['docs/guide.md', 'README.md']],
  ['mixed code and docs', ['src/a.ts', 'docs/guide.md']],
  ['mixed test and docs', ['src/a.test.ts', 'docs/guide.md']],
];

describe('spawned reviewer set equals the required set (AISDLC-1468)', () => {
  for (const securityAlways of [false, true]) {
    it.each(DIFFS)(`%s diff, securityReview: always=${securityAlways}`, async (_label, paths) => {
      gitInit(securityAlways);
      const runner = new FakeRunner()
        .on(/ diff --text --no-ext-diff --no-textconv .*\.\.\.HEAD$/, ok('d\n'))
        .on(/ diff --name-only -z .*\.\.\.HEAD$/, ok(`${paths.join('\0')}\0`))
        .on(/--numstat/, ok(''));
      const built = await buildReviewPrompts({
        taskId: 'AISDLC-1',
        task,
        branch: 'b',
        worktreePath: tmp,
        workDir: tmp,
        runner: runner.toRunner(),
        codexAvailable: false,
        sourceKind: 'backlog',
      });
      const spawned = built.prompts.map((p) => p.reviewer).sort();
      // The gate reads the base config itself (review-finalize / verdict-cli).
      const gateAlways = await securityReviewAlwaysAt(defaultRunner, tmp, 'origin/main');
      expect(gateAlways).toBe(securityAlways);
      expect(built.securityAlways).toBe(securityAlways);
      const required = computeRequiredReviewers({
        changedPaths: paths,
        securityAlways: gateAlways,
      }).required;
      expect(spawned).toEqual([...required].sort());
    });
  }
});

/** Step 7 for `paths` in the tmp repo: the reviewer names it spawns. */
async function spawnFor(paths: readonly string[]): Promise<string[]> {
  const runner = new FakeRunner()
    .on(/ diff --text --no-ext-diff --no-textconv .*\.\.\.HEAD$/, ok('d\n'))
    .on(/ diff --name-only -z .*\.\.\.HEAD$/, ok(`${paths.join('\0')}\0`))
    .on(/--numstat/, ok(''));
  const built = await buildReviewPrompts({
    taskId: 'AISDLC-1',
    task,
    branch: 'b',
    worktreePath: tmp,
    workDir: tmp,
    runner: runner.toRunner(),
    codexAvailable: false,
    sourceKind: 'backlog',
  });
  return built.prompts.map((p) => p.reviewer).sort();
}

/** Step 8 with every spawned reviewer approving: the roles the coverage gate reports missing. */
async function step8Missing(
  paths: readonly string[],
  approved: readonly string[],
  baseConfig: string,
): Promise<{ missing: string[]; required: string[] | undefined }> {
  const h = makeHarness({ env: { ...process.env } });
  try {
    h.runner
      .on(/^git diff --name-only/, ok(`${paths.join('\n')}\n`))
      .on(/^git show origin\/.*:\.ai-sdlc\/review-config\.yaml$/, ok(baseConfig));
    const verdict = await aggregateRound(
      approved.map((agentId) => ({
        agentId,
        harness: 'claude-code',
        approved: true,
        findings: [],
      })),
      '',
    );
    const missing = await enforceReviewerCoverage(h.ctx, makeState(h.root), verdict);
    return { missing, required: verdict.verdictRecordDraft?.coverage.required };
  } finally {
    h.cleanup();
  }
}

// AISDLC-1473: the configured three-reviewer set is spawned by Step 7 and required by Step 8,
// and a round where every spawned reviewer approves passes the gate.
describe('configured reviewerSet: three (AISDLC-1473)', () => {
  const THREE = ['code-reviewer', 'security-reviewer', 'test-reviewer'];
  const CASES: Array<[string, string[]]> = [
    ['code', ['src/a.ts']],
    ['docs-only', ['docs/guide.md']],
  ];
  for (const via of ['env', 'base config'] as const) {
    it.each(CASES)(
      `%s diff via ${via}: step 7 spawns three, step 8 approves`,
      async (_l, paths) => {
        gitInit(false, via === 'base config' ? 'reviewerSet: three\n' : '');
        if (via === 'env') process.env.AI_SDLC_REVIEWER_SET = 'three';
        const spawned = await spawnFor(paths);
        expect(spawned).toEqual(THREE);
        const base = via === 'base config' ? 'reviewerSet: three\n' : '';
        const r = await step8Missing(paths, spawned, base);
        expect(r.missing).toEqual([]);
        expect([...(r.required ?? [])].sort()).toEqual(THREE);
        // Step 8 requires the set Step 7 spawned: the two-reviewer set is short.
        const short = await step8Missing(
          paths,
          ['correctness-reviewer', 'security-reviewer'],
          base,
        );
        expect(short.missing).toEqual(['code-reviewer', 'test-reviewer']);
      },
    );
  }

  it('the default code diff accepts the larger three-reviewer set', async () => {
    expect((await step8Missing(['src/a.ts'], THREE, '')).missing).toEqual([]);
  });
});

describe('reviewerSetForDiff (AISDLC-1468)', () => {
  it.each([
    [['src/a.test.ts'], false, 'correctness-only', ['correctness-reviewer']],
    [['docs/guide.md'], false, 'correctness-only', ['correctness-reviewer']],
    [['src/a.test.ts'], true, 'two', ['correctness-reviewer', 'security-reviewer']],
    [['src/a.ts'], false, 'two', ['correctness-reviewer', 'security-reviewer']],
    [
      ['.github/workflows/ci.yml'],
      false,
      'three',
      ['code-reviewer', 'test-reviewer', 'security-reviewer'],
    ],
    [null, false, 'three', ['code-reviewer', 'test-reviewer', 'security-reviewer']],
  ] as const)('%j securityAlways=%s is %s', (paths, securityAlways, kind, reviewers) => {
    const r = reviewerSetForDiff({ changedPaths: paths, securityAlways });
    expect(r.kind).toBe(kind);
    expect(r.reviewers).toEqual(reviewers);
  });

  it('requireThree keeps three on a test-only diff', () => {
    expect(reviewerSetForDiff({ changedPaths: ['src/a.test.ts'], requireThree: true }).kind).toBe(
      'three',
    );
  });

  it('names the scope classification when it narrows', () => {
    expect(reviewerSetForDiff({ changedPaths: ['docs/guide.md'] }).reason).toBe(
      'scope:docs-adjacent',
    );
  });

  it('reduceForReviewScope narrows exactly when the shared rule does', () => {
    const read = (yaml: string) => () => yaml;
    const two = ['correctness-reviewer', 'security-reviewer'] as const;
    for (const [, changed] of DIFFS) {
      for (const yaml of ['', 'securityReview: always\n']) {
        const reduced = reduceForReviewScope({
          reviewers: [...two],
          changedFiles: changed,
          readBaseConfig: read(yaml),
        }).reviewers;
        const rule = reviewerSetForDiff({ changedPaths: changed, securityAlways: yaml !== '' });
        expect(reduced.length === 1).toBe(rule.kind === 'correctness-only');
      }
    }
  });
});

describe('securityReviewAlwaysAt (AISDLC-1468)', () => {
  it('reads the flag from the ref', async () => {
    const r = new FakeRunner().on(/^git show/, ok('securityReview: always\n')).toRunner();
    expect(await securityReviewAlwaysAt(r, tmp, 'origin/main')).toBe(true);
  });

  it('reads an absent file as false', async () => {
    const r = new FakeRunner()
      .on(/^git show/, fail("fatal: path '.ai-sdlc/review-config.yaml' does not exist in 'x'"))
      .toRunner();
    expect(await securityReviewAlwaysAt(r, tmp, 'origin/main')).toBe(false);
  });

  it('fails closed on any other git error or a throwing runner', async () => {
    const r = new FakeRunner().on(/^git show/, fail('fatal: bad object')).toRunner();
    expect(await securityReviewAlwaysAt(r, tmp, 'origin/main')).toBe(true);
    const boom = async (): Promise<never> => {
      throw new Error('spawn failed');
    };
    expect(await securityReviewAlwaysAt(boom, tmp, 'origin/main')).toBe(true);
  });
});
