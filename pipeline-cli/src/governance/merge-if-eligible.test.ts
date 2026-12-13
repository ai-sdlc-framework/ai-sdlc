/**
 * Hermetic tests for the `merge-if-eligible` deterministic core
 * (RFC-0048 Phase 3). No real `gh` calls: every test drives a `FakeRunner`;
 * the policy-from-git and verified-root tests use real git in temp dirs.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localDiffChangedFiles } from './local-pr-diff.js';

vi.mock('./local-pr-diff.js', async (orig) => ({
  ...(await orig<typeof import('./local-pr-diff.js')>()),
  localDiffChangedFiles: vi.fn(() => ({ refusal: 'local diff: could not fetch head (test)' })),
}));
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  deriveTaskId,
  evaluateMergeEligibility,
  decisionsSyncPathRefusal,
  docsLanePathRefusal,
  evaluatePrTrust,
  governanceSensitiveChanges,
  isGovernanceSensitivePath,
  fetchCommitLogins,
  fetchPrSnapshot,
  fetchRequiredChecks,
  fetchShaChecks,
  isBacklogTaskFileFor,
  isTrustedSourceKind,
  parseGovernanceBlock,
  readFileFromMain,
  readTaskPrefix,
  resolveMainSha,
  resolveGovernanceFromYaml,
  resolveRepoSlug,
  resolveTargetRepo,
  runMergeIfEligible,
  STRICT_DEFAULTS,
  stateForRequired,
  supersededCancelledRows,
  taskFileOnMain,
  type GovernancePolicy,
  type PrSnapshot,
  type RunMergeIfEligibleOptions,
  defaultBacklogAuditWriter,
  type BacklogAuditWriter,
  type BacklogMergeAuditRecord,
} from './merge-if-eligible.js';
import { type ExecResult, type Runner } from '../runtime/exec.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  DOCS_ONLY_PATTERN,
  RECORDS_ONLY_PATTERN,
} from '../../attestation-core/docs-only-paths.mjs';

const ORIGINAL_ENV = { ...process.env };

// ── FakeRunner ────────────────────────────────────────────────────────

interface RecordedCall {
  command: string;
  args: string[];
}

function makeFakeRunner(handlers: Record<string, Partial<ExecResult> | Error>) {
  const calls: RecordedCall[] = [];
  const runner: Runner = async (command, args, opts) => {
    calls.push({ command, args });
    const key = `${command} ${args.join(' ')}`;
    // Default PR read-back (AISDLC-1009): an explicit handler naming autoMergeRequest wins.
    if (
      key.includes('autoMergeRequest,state,mergeCommit') &&
      !Object.keys(handlers).some((h) => h.includes('autoMergeRequest'))
    ) {
      return {
        stdout: JSON.stringify({ autoMergeRequest: { enabledAt: 'now' }, state: 'OPEN' }),
        stderr: '',
        code: 0,
      };
    }
    for (const [pattern, response] of Object.entries(handlers)) {
      if (key.includes(pattern)) {
        if (response instanceof Error) throw response;
        const r: ExecResult = { stdout: '', stderr: '', code: 0, ...response };
        if (r.code !== 0 && !opts?.allowFailure) {
          throw new Error(`fake ${key} failed`);
        }
        return r;
      }
    }
    throw new Error(`no fake handler registered for: ${key}`);
  };
  return { runner, calls };
}

const GREEN_CLEAN_POLICY: GovernancePolicy = {
  allowMerge: 'onGreenClean',
  allowForcePush: false,
  allowClosePrIssue: false,
  allowBranchDelete: false,
  allowResetHard: false,
};

const HEAD_A = 'a'.repeat(40);
const HEAD_B = 'b'.repeat(40);
const GREEN_YAML =
  'spec:\n  governance:\n    allowMerge: onGreenClean\n    mergeAuthors: [operator]\n';
const NEVER_YAML = 'spec:\n  governance:\n    allowMerge: never\n    mergeAuthors: [operator]\n';

/** A trusted, mergeable PR-view response; override single fields. */
function prView(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    headRefOid: HEAD_A,
    headRefName: 'ai-sdlc/aisdlc-9-do-thing',
    baseRefName: 'main',
    isCrossRepository: false,
    author: { login: 'operator' },
    title: 'fix(spec): do the thing (AISDLC-9)',
    mergeStateStatus: 'CLEAN',
    files: [{ path: 'backlog/completed/aisdlc-9 - do the thing.md', changeType: 'ADDED' }],
    ...overrides,
  });
}

const SNAPSHOT: PrSnapshot = {
  headRefOid: HEAD_A,
  headRefName: 'ai-sdlc/aisdlc-9-do-thing',
  baseRefName: 'main',
  isCrossRepository: false,
  authorLogin: 'operator',
  title: 'fix(spec): do the thing (AISDLC-9)',
  mergeStateStatus: 'CLEAN',
  files: [],
  labels: [],
  autoMergeArmed: false,
};

type Run = [name: string, status: string, conclusion: string | null];

/** Handlers for the head-commit check runs + statuses queries (one JSON object per line). */
function shaChecks(
  sha: string,
  runs: Run[],
  statuses: Array<[string, string]> = [],
): Record<string, Partial<ExecResult>> {
  const lines = (xs: unknown[]) => xs.map((x) => JSON.stringify(x)).join('\n');
  return {
    [`commits/${sha}/check-runs`]: {
      stdout: lines(runs.map(([name, status, conclusion]) => ({ name, status, conclusion }))),
    },
    [`commits/${sha}/status`]: {
      stdout: lines(statuses.map(([context, state]) => ({ context, state }))),
    },
  };
}

const SHA_BACKLOG = '1'.repeat(40);
const SHA_TASKS = '2'.repeat(40);
const SHA_COMPLETED = '3'.repeat(40);

/** Handlers for the git-trees walk main -> backlog -> tasks/completed (names are file names). */
function treeHandlers(
  names: { tasks?: string[]; completed?: string[] },
  opts: { truncatedDir?: 'root' | 'backlog' | 'tasks' | 'completed' } = {},
): Record<string, Partial<ExecResult>> {
  const tree = (entries: Array<[string, string, string]>, dir: string) =>
    JSON.stringify({
      truncated: opts.truncatedDir === dir,
      tree: entries.map(([path, type, sha]) => ({ path, type, sha })),
    });
  const blobs = (xs: string[] = []) =>
    xs.map((n): [string, string, string] => [n, 'blob', '4'.repeat(40)]);
  return {
    [`git/trees/${MAIN_SHA} --jq`]: {
      stdout: tree(
        [
          ['backlog', 'tree', SHA_BACKLOG],
          ['README.md', 'blob', '5'.repeat(40)],
        ],
        'root',
      ),
    },
    [`git/trees/${SHA_BACKLOG} --jq`]: {
      stdout: tree(
        [
          ['tasks', 'tree', SHA_TASKS],
          ['completed', 'tree', SHA_COMPLETED],
        ],
        'backlog',
      ),
    },
    [`git/trees/${SHA_TASKS} --jq`]: { stdout: tree(blobs(names.tasks), 'tasks') },
    [`git/trees/${SHA_COMPLETED} --jq`]: { stdout: tree(blobs(names.completed), 'completed') },
  };
}

const MAIN_SHA = 'c'.repeat(40);

/** `git/ref/heads/main` answer: the main BRANCH resolved to one commit. */
const MAIN_REF: Record<string, Partial<ExecResult>> = {
  'git/ref/heads/main': { stdout: JSON.stringify({ type: 'commit', sha: MAIN_SHA }) },
};

type Changed = [filename: string, status?: string, previous?: string];

/** Compare-endpoint answer (one JSON object per line, as `--paginate --jq` prints). */
function changedFiles(list: Changed[]): Record<string, Partial<ExecResult>> {
  return {
    'compare/': {
      stdout: list
        .map(([filename, status = 'added', previous]) =>
          JSON.stringify({ filename, status, previous_filename: previous }),
        )
        .join('\n'),
    },
  };
}

const CLEAN_FILES = changedFiles([
  ['backlog/completed/aisdlc-9 - do the thing.md'],
  ['pipeline-cli/src/foo.ts', 'modified'],
]);

const COMMIT_OPERATOR = {
  [`commits/${HEAD_A} --jq {author`]: {
    stdout: JSON.stringify({ author: 'operator', committer: 'operator' }),
  },
};

// ── evaluateMergeEligibility (pure) ──────────────────────────────────

// ── evaluateMergeEligibility (pure) ──────────────────────────────────

describe('evaluateMergeEligibility', () => {
  it('AC1 — refuses under strict allowMerge: never', () => {
    const result = evaluateMergeEligibility({
      policy: STRICT_DEFAULTS,
      sourceKind: 'backlog',
      mergeStateStatus: 'CLEAN',
      requiredChecks: [{ name: 'ci', state: 'SUCCESS' }],
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/governance\.allowMerge is never/);
    // AISDLC-753: names the key and the file, not a human-merge rule.
    expect(result.reason).toContain('set onGreenClean in .ai-sdlc/agent-role.yaml');
    expect(result.reason).not.toMatch(/human/i);
  });

  it('AC2 — merges when green + CLEAN + trusted under onGreenClean', () => {
    const result = evaluateMergeEligibility({
      policy: GREEN_CLEAN_POLICY,
      sourceKind: 'backlog',
      mergeStateStatus: 'CLEAN',
      requiredChecks: [
        { name: 'ci', state: 'SUCCESS' },
        { name: 'verify-attestation', state: 'success' },
      ],
    });
    expect(result.eligible).toBe(true);
    expect(result.reason).toMatch(/eligible for agent-initiated merge/);
  });

  it('refuses when a required check is not green', () => {
    const result = evaluateMergeEligibility({
      policy: GREEN_CLEAN_POLICY,
      sourceKind: 'backlog',
      mergeStateStatus: 'CLEAN',
      requiredChecks: [
        { name: 'ci', state: 'SUCCESS' },
        { name: 'Backlog Drift', state: 'FAILURE' },
      ],
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/Backlog Drift=FAILURE/);
  });

  it('refuses when a required check is still PENDING/queued (not yet SUCCESS)', () => {
    // A merge-authorization gate must treat an unfinished check as not-green
    // (fail-closed) — a queued check that later fails would otherwise slip a
    // premature merge through. Only an exact SUCCESS is green.
    const result = evaluateMergeEligibility({
      policy: GREEN_CLEAN_POLICY,
      sourceKind: 'backlog',
      mergeStateStatus: 'CLEAN',
      requiredChecks: [
        { name: 'ci', state: 'SUCCESS' },
        { name: 'ai-sdlc/pr-ready', state: 'PENDING' },
      ],
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/ai-sdlc\/pr-ready=PENDING/);
  });

  it('refuses when mergeStateStatus is not CLEAN', () => {
    const result = evaluateMergeEligibility({
      policy: GREEN_CLEAN_POLICY,
      sourceKind: 'backlog',
      mergeStateStatus: 'BEHIND',
      requiredChecks: [{ name: 'ci', state: 'SUCCESS' }],
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/mergeStateStatus="BEHIND"/);
  });

  it('AC3 — never merges an untrusted (gh-issue) sourceKind, even green+CLEAN', () => {
    const result = evaluateMergeEligibility({
      policy: GREEN_CLEAN_POLICY,
      sourceKind: 'gh-issue',
      mergeStateStatus: 'CLEAN',
      requiredChecks: [{ name: 'ci', state: 'SUCCESS' }],
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/sourceKind="gh-issue" is not trusted/);
  });

  it('refuses an unset sourceKind (fail-closed)', () => {
    const result = evaluateMergeEligibility({
      policy: GREEN_CLEAN_POLICY,
      sourceKind: undefined,
      mergeStateStatus: 'CLEAN',
      requiredChecks: [{ name: 'ci', state: 'SUCCESS' }],
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/sourceKind="\(unset\)" is not trusted/);
  });

  it('refuses an empty required-checks set even when green+CLEAN+trusted (fail-closed)', () => {
    const result = evaluateMergeEligibility({
      policy: GREEN_CLEAN_POLICY,
      sourceKind: 'backlog',
      mergeStateStatus: 'CLEAN',
      requiredChecks: [],
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/no required checks were resolved/);
  });
});

describe('isTrustedSourceKind', () => {
  it('trusts only "backlog"', () => {
    expect(isTrustedSourceKind('backlog')).toBe(true);
    expect(isTrustedSourceKind('gh-issue')).toBe(false);
    expect(isTrustedSourceKind(undefined)).toBe(false);
  });
});

describe('fetchRequiredChecks', () => {
  it('parses the real required-checks set from `gh pr checks --required`', async () => {
    const { runner } = makeFakeRunner({
      'gh pr checks 42 --required': {
        stdout: JSON.stringify([
          { name: 'ci', state: 'SUCCESS' },
          { name: 'verify-attestation', state: 'SUCCESS' },
          { name: 'migration-mutation-gate', state: 'PENDING' },
        ]),
      },
    });
    const result = await fetchRequiredChecks(42, 'org/repo', runner);
    expect(result).toEqual({
      fetchFailed: false,
      checks: [
        { name: 'ci', state: 'SUCCESS' },
        { name: 'verify-attestation', state: 'SUCCESS' },
        { name: 'migration-mutation-gate', state: 'PENDING' },
      ],
    });
  });

  it('AC-3/AC-5 — a repo with no required contexts returns an empty-but-SUCCESSFUL result, not a failure', async () => {
    const { runner } = makeFakeRunner({
      'gh pr checks 42 --required': { stdout: '[]' },
    });
    const result = await fetchRequiredChecks(42, 'org/repo', runner);
    expect(result).toEqual({ fetchFailed: false, checks: [] });
  });

  it('AC-5 — fetchFailed=true on gh failure (fail-closed downstream, never conflated with "no required contexts")', async () => {
    const { runner } = makeFakeRunner({
      'gh pr checks 42 --required': { code: 1, stderr: 'not found' },
    });
    const result = await fetchRequiredChecks(42, 'org/repo', runner);
    expect(result).toEqual({ fetchFailed: true, checks: [] });
  });

  it('AC-5 — fetchFailed=true on unparseable JSON', async () => {
    const { runner } = makeFakeRunner({
      'gh pr checks 42 --required': { stdout: 'not json' },
    });
    const result = await fetchRequiredChecks(42, 'org/repo', runner);
    expect(result).toEqual({ fetchFailed: true, checks: [] });
  });

  it('AISDLC-620 AC-1/AC-2 — the "no required checks reported" sentinel on exit-1 is treated as a SUCCESSFUL empty fetch, not a failure', async () => {
    const { runner } = makeFakeRunner({
      'gh pr checks 42 --required': {
        code: 1,
        stderr: "no required checks reported on the 'main' branch",
      },
    });
    const result = await fetchRequiredChecks(42, 'org/repo', runner);
    expect(result).toEqual({ fetchFailed: false, checks: [] });
  });

  it('AISDLC-620 AC-1/AC-2 — the sentinel match is case-insensitive and stderr-only (never matched against stdout content)', async () => {
    const { runner } = makeFakeRunner({
      'gh pr checks 42 --required': {
        code: 1,
        stderr: "NO REQUIRED CHECKS REPORTED on the 'release/1.x' branch",
      },
    });
    const result = await fetchRequiredChecks(42, 'org/repo', runner);
    expect(result).toEqual({ fetchFailed: false, checks: [] });
  });

  it('AISDLC-620 AC-2 — a GENUINE exit-1 error that does NOT match the sentinel still fails closed', async () => {
    const { runner } = makeFakeRunner({
      'gh pr checks 42 --required': {
        code: 1,
        stderr: 'gh: authentication required. run `gh auth login`',
      },
    });
    const result = await fetchRequiredChecks(42, 'org/repo', runner);
    expect(result).toEqual({ fetchFailed: true, checks: [] });
  });

  it('AISDLC-620 AC-2 — a genuine network-failure exit-1 still fails closed', async () => {
    const { runner } = makeFakeRunner({
      'gh pr checks 42 --required': {
        code: 1,
        stderr: 'error connecting to api.github.com: dial tcp: lookup api.github.com: no such host',
      },
    });
    const result = await fetchRequiredChecks(42, 'org/repo', runner);
    expect(result).toEqual({ fetchFailed: true, checks: [] });
  });
});

describe('fetchPrSnapshot', () => {
  it('reads head, merge state, provenance and files in ONE gh pr view call', async () => {
    const { runner, calls } = makeFakeRunner({ 'gh pr view 42': { stdout: prView() } });
    const snap = await fetchPrSnapshot(42, 'org/repo', runner);
    expect(snap).toMatchObject({
      headRefOid: HEAD_A,
      baseRefName: 'main',
      isCrossRepository: false,
      authorLogin: 'operator',
      mergeStateStatus: 'CLEAN',
    });
    expect(snap?.files).toEqual([
      { path: 'backlog/completed/aisdlc-9 - do the thing.md', changeType: 'ADDED' },
    ]);
    expect(calls).toHaveLength(1);
    const fields = calls[0].args[calls[0].args.indexOf('--json') + 1];
    for (const f of ['headRefOid', 'mergeStateStatus', 'isCrossRepository', 'author', 'files']) {
      expect(fields).toContain(f);
    }
  });

  it('returns null on gh failure, unparseable output, or any malformed/missing field', async () => {
    const failing = makeFakeRunner({ 'gh pr view 42': { code: 1, stderr: 'boom' } });
    expect(await fetchPrSnapshot(42, 'org/repo', failing.runner)).toBeNull();
    const garbage = makeFakeRunner({ 'gh pr view 42': { stdout: 'not json' } });
    expect(await fetchPrSnapshot(42, 'org/repo', garbage.runner)).toBeNull();
    for (const bad of [
      { headRefOid: 'abc' },
      { headRefOid: undefined },
      { isCrossRepository: undefined },
      { isCrossRepository: 'false' },
      { author: null },
      { author: {} },
      { baseRefName: undefined },
      { headRefName: undefined },
      { title: undefined },
      { mergeStateStatus: undefined },
    ]) {
      const r = makeFakeRunner({ 'gh pr view 42': { stdout: prView(bad) } });
      expect(await fetchPrSnapshot(42, 'org/repo', r.runner)).toBeNull();
    }
  });

  it('tolerates a missing files array (treated as no files)', async () => {
    const r = makeFakeRunner({ 'gh pr view 42': { stdout: prView({ files: undefined }) } });
    expect((await fetchPrSnapshot(42, 'org/repo', r.runner))?.files).toEqual([]);
  });
});

describe('resolveRepoSlug', () => {
  it('parses the repo slug', async () => {
    const { runner } = makeFakeRunner({ 'gh repo view': { stdout: 'org/repo\n' } });
    expect(await resolveRepoSlug(runner)).toBe('org/repo');
  });

  it('returns null (never throws) on gh failure or an implausible slug', async () => {
    const failing = makeFakeRunner({ 'gh repo view': { code: 1, stderr: 'not a repo' } });
    expect(await resolveRepoSlug(failing.runner)).toBeNull();
    const garbage = makeFakeRunner({ 'gh repo view': { stdout: 'two words\n' } });
    expect(await resolveRepoSlug(garbage.runner)).toBeNull();
  });
});

describe('fetchShaChecks (bound to the exact head commit)', () => {
  it('maps check runs and statuses of THAT sha, reading every page', async () => {
    const { runner, calls } = makeFakeRunner(
      shaChecks(
        HEAD_A,
        [
          ['ci', 'completed', 'success'],
          ['lint', 'completed', 'neutral'],
          ['slow', 'in_progress', null],
          ['broken', 'completed', 'failure'],
          ['odd', 'completed', null],
        ],
        [['legacy/ci', 'success']],
      ),
    );
    const res = await fetchShaChecks(HEAD_A, 'org/repo', runner);
    expect(res.fetchFailed).toBe(false);
    expect(res.checks).toEqual([
      { name: 'ci', state: 'SUCCESS' },
      { name: 'lint', state: 'NEUTRAL' },
      { name: 'slow', state: 'PENDING' },
      { name: 'broken', state: 'FAILURE' },
      { name: 'odd', state: 'UNKNOWN' },
      { name: 'legacy/ci', state: 'SUCCESS' },
    ]);
    expect(calls.map((c) => c.args[1])).toEqual([
      `repos/org/repo/commits/${HEAD_A}/check-runs?per_page=100`,
      `repos/org/repo/commits/${HEAD_A}/status?per_page=100`,
    ]);
    expect(calls.every((c) => c.args.includes('--paginate'))).toBe(true);
  });

  it('handles more than one page (150 check runs) without refusing', async () => {
    const many = Array.from({ length: 150 }, (_, i): Run => [`job-${i}`, 'completed', 'success']);
    const res = await fetchShaChecks(
      HEAD_A,
      'org/repo',
      makeFakeRunner(shaChecks(HEAD_A, many)).runner,
    );
    expect(res.fetchFailed).toBe(false);
    expect(res.checks).toHaveLength(150);
  });

  it('fails closed on gh errors and malformed output', async () => {
    const base = shaChecks(HEAD_A, [['ci', 'completed', 'success']]);
    const bad = (patch: Record<string, Partial<ExecResult>>) =>
      fetchShaChecks(HEAD_A, 'org/repo', makeFakeRunner({ ...base, ...patch }).runner);
    expect((await bad({ [`commits/${HEAD_A}/check-runs`]: { code: 1 } })).fetchFailed).toBe(true);
    expect((await bad({ [`commits/${HEAD_A}/status`]: { code: 1 } })).fetchFailed).toBe(true);
    expect((await bad({ [`commits/${HEAD_A}/check-runs`]: { stdout: 'nope' } })).fetchFailed).toBe(
      true,
    );
    expect((await bad({ [`commits/${HEAD_A}/status`]: { stdout: '{"x":1}' } })).fetchFailed).toBe(
      true,
    );
    expect(
      (
        await bad({
          [`commits/${HEAD_A}/check-runs`]: { stdout: '{"name":"a","status":"x"}\nbroken' },
        })
      ).fetchFailed,
    ).toBe(true);
  });
});

describe('stateForRequired', () => {
  it('is MISSING when absent, SUCCESS when all match green, else the first non-green state', () => {
    const results = [
      { name: 'ci', state: 'SUCCESS' },
      { name: 'dup', state: 'SUCCESS' },
      { name: 'dup', state: 'FAILURE' },
    ];
    expect(stateForRequired('nope', results)).toBe('MISSING');
    expect(stateForRequired('ci', results)).toBe('SUCCESS');
    expect(stateForRequired('dup', results)).toBe('FAILURE');
  });
});

// AISDLC-1462: the #3126 shape. One push plus the ready flip started two gate runs on the head;
// the concurrency group cancelled run A (suite 11), run B (suite 12) passed.
const GATE_APP = 15368;
const GATE_WF = 777;
type SuiteRow = [
  name: string,
  status: string,
  conclusion: string | null,
  app: number,
  suite: number,
];
function supersededShape(
  rows: SuiteRow[],
  workflowRuns: Array<[id: number, workflowId: number, suite: number, conclusion: string | null]>,
): Record<string, Partial<ExecResult>> {
  const lines = (xs: unknown[]) => xs.map((x) => JSON.stringify(x)).join('\n');
  return {
    [`commits/${HEAD_A}/check-runs`]: {
      stdout: lines(
        rows.map(([name, status, conclusion, app, suite]) => ({
          name,
          status,
          conclusion,
          app,
          suite,
        })),
      ),
    },
    [`commits/${HEAD_A}/status`]: { stdout: '' },
    [`actions/runs?head_sha=${HEAD_A}`]: {
      stdout: lines(
        workflowRuns.map(([id, workflowId, suite, conclusion]) => ({
          id,
          workflowId,
          suite,
          conclusion,
        })),
      ),
    },
  };
}
const RUN_A_CANCELLED: SuiteRow[] = [
  ['Backlog Drift', 'completed', 'cancelled', GATE_APP, 11],
  ['ai-sdlc/pr-ready', 'completed', 'failure', GATE_APP, 11],
];
const RUN_B_GREEN: SuiteRow[] = [
  ['Backlog Drift', 'completed', 'success', GATE_APP, 12],
  ['ai-sdlc/pr-ready', 'completed', 'success', GATE_APP, 12],
];
const TWO_GATE_RUNS: Array<[number, number, number, string | null]> = [
  [45950341394, GATE_WF, 11, 'cancelled'],
  [45950342401, GATE_WF, 12, 'success'],
];

describe('superseded cancelled gate run (AISDLC-1462)', () => {
  it('reads a required check green when the newest run passed and the red row is a cancelled older run', async () => {
    const { runner, calls } = makeFakeRunner(
      supersededShape([...RUN_A_CANCELLED, ...RUN_B_GREEN], TWO_GATE_RUNS),
    );
    const res = await fetchShaChecks(HEAD_A, 'org/repo', runner);
    expect(res.fetchFailed).toBe(false);
    expect(stateForRequired('ai-sdlc/pr-ready', res.checks)).toBe('SUCCESS');
    expect(stateForRequired('Backlog Drift', res.checks)).toBe('SUCCESS');
    expect(calls.map((c) => c.args[1])).toContain(
      `repos/org/repo/actions/runs?head_sha=${HEAD_A}&per_page=100`,
    );
  });

  it('still blocks when the newest run is pending or red', async () => {
    const pending: SuiteRow[] = [['ai-sdlc/pr-ready', 'in_progress', null, GATE_APP, 12]];
    const red: SuiteRow[] = [['ai-sdlc/pr-ready', 'completed', 'failure', GATE_APP, 12]];
    for (const [rows, want] of [
      [pending, 'PENDING'],
      [red, 'FAILURE'],
    ] as const) {
      const res = await fetchShaChecks(
        HEAD_A,
        'org/repo',
        makeFakeRunner(supersededShape([...RUN_A_CANCELLED, ...rows], TWO_GATE_RUNS)).runner,
      );
      expect(stateForRequired('ai-sdlc/pr-ready', res.checks)).toBe(want);
    }
  });

  it('AISDLC-663.5 regression: a failing same-name row from a different app or workflow still blocks', async () => {
    // Different app: an impostor posting `ai-sdlc/pr-ready` from another App in the cancelled suite.
    const otherApp = await fetchShaChecks(
      HEAD_A,
      'org/repo',
      makeFakeRunner(
        supersededShape(
          [['ai-sdlc/pr-ready', 'completed', 'failure', 999, 11], ...RUN_B_GREEN],
          TWO_GATE_RUNS,
        ),
      ).runner,
    );
    expect(stateForRequired('ai-sdlc/pr-ready', otherApp.checks)).toBe('FAILURE');
    // Different workflow: the cancelled run belongs to another workflow file.
    const otherWorkflow = await fetchShaChecks(
      HEAD_A,
      'org/repo',
      makeFakeRunner(
        supersededShape(
          [...RUN_A_CANCELLED, ...RUN_B_GREEN],
          [
            [45950341394, 888, 11, 'cancelled'],
            [45950342401, GATE_WF, 12, 'success'],
          ],
        ),
      ).runner,
    );
    expect(stateForRequired('ai-sdlc/pr-ready', otherWorkflow.checks)).toBe('FAILURE');
    // A red row whose run was NOT cancelled is never dropped.
    expect(
      supersededCancelledRows(
        [
          { name: 'x', status: 'completed', conclusion: 'failure', app: 1, suite: 11 },
          { name: 'x', status: 'completed', conclusion: 'success', app: 1, suite: 12 },
          { name: 'x', status: 'completed', conclusion: 'failure', app: 1, suite: null },
        ],
        [
          { id: 1, workflowId: 1, suite: 11, conclusion: 'failure' },
          { id: 2, workflowId: 1, suite: 12, conclusion: 'success' },
        ],
      ),
    ).toEqual([]);
  });

  it('keeps the strict reading when the workflow-runs read fails, and skips it without duplicates', async () => {
    for (const patch of [
      { [`actions/runs?head_sha=${HEAD_A}`]: { code: 1 } },
      { [`actions/runs?head_sha=${HEAD_A}`]: { stdout: 'not json' } },
      { [`actions/runs?head_sha=${HEAD_A}`]: new Error('boom') },
    ]) {
      const res = await fetchShaChecks(
        HEAD_A,
        'org/repo',
        makeFakeRunner({
          ...supersededShape([...RUN_A_CANCELLED, ...RUN_B_GREEN], TWO_GATE_RUNS),
          ...patch,
        }).runner,
      );
      expect(res.fetchFailed).toBe(false);
      expect(stateForRequired('ai-sdlc/pr-ready', res.checks)).toBe('FAILURE');
    }
    const { runner, calls } = makeFakeRunner(supersededShape(RUN_B_GREEN, TWO_GATE_RUNS));
    await fetchShaChecks(HEAD_A, 'org/repo', runner);
    expect(calls.some((c) => String(c.args[1]).includes('actions/runs'))).toBe(false);
  });
});

describe('fetchCommitLogins', () => {
  it('reads author and committer logins for the exact sha, null when unlinked', async () => {
    const { runner, calls } = makeFakeRunner({
      [`commits/${HEAD_A} --jq {author`]: { stdout: '{"author":"operator","committer":null}' },
    });
    expect(await fetchCommitLogins(HEAD_A, 'org/repo', runner)).toEqual({
      author: 'operator',
      committer: null,
    });
    expect(calls[0].args[1]).toBe(`repos/org/repo/commits/${HEAD_A}`);
  });

  it('returns null on gh failure or unparseable output', async () => {
    const f = makeFakeRunner({ 'commits/': { code: 1 } });
    expect(await fetchCommitLogins(HEAD_A, 'org/repo', f.runner)).toBeNull();
    const g = makeFakeRunner({ 'commits/': { stdout: 'x' } });
    expect(await fetchCommitLogins(HEAD_A, 'org/repo', g.runner)).toBeNull();
  });
});

describe('deriveTaskId + isBacklogTaskFileFor', () => {
  it('derives the id from the ai-sdlc/<id>-... branch, including dotted sub-ids', () => {
    expect(deriveTaskId('ai-sdlc/aisdlc-663.5-harden-it', 'whatever').taskId).toBe('aisdlc-663.5');
    expect(deriveTaskId('ai-sdlc/AISDLC-9', 'x').taskId).toBe('aisdlc-9');
  });

  it('falls back to a trailing (ID) in the title when the branch has no id', () => {
    expect(deriveTaskId('feature/foo', 'fix(spec): x (AISDLC-12)').taskId).toBe('aisdlc-12');
  });

  it('refuses disagreeing branch/title ids and returns null when neither names a task', () => {
    const c = deriveTaskId('ai-sdlc/aisdlc-1-a', 'fix: a (AISDLC-2)');
    expect(c.taskId).toBeNull();
    expect(c.conflict).toMatch(/aisdlc-1/i);
    expect(deriveTaskId('feature/foo', 'fix: a').taskId).toBeNull();
  });

  it('accepts only the repo backlog id shape: issue-N and gh-issue-N never qualify', () => {
    expect(deriveTaskId('ai-sdlc/issue-12', 'fix: a').taskId).toBeNull();
    expect(deriveTaskId('ai-sdlc/gh-issue-12-x', 'fix: a (gh-issue-12)').taskId).toBeNull();
    expect(deriveTaskId('ai-sdlc/other-5-x', 'fix: a (OTHER-5)').taskId).toBeNull();
    // A different configured prefix is honoured, the default one is not.
    expect(deriveTaskId('ai-sdlc/proj-5-x', 'fix: a', 'PROJ').taskId).toBe('proj-5');
    expect(deriveTaskId('ai-sdlc/aisdlc-5-x', 'fix: a', 'PROJ').taskId).toBeNull();
  });

  it('matches only backlog/{tasks,completed}/<id> - <slug>.md (id is not a prefix of another id)', () => {
    expect(isBacklogTaskFileFor('aisdlc-9', 'backlog/tasks/aisdlc-9 - x.md')).toBe(true);
    expect(isBacklogTaskFileFor('aisdlc-9', 'backlog/completed/AISDLC-9 - x.md')).toBe(true);
    expect(isBacklogTaskFileFor('aisdlc-9', 'backlog/tasks/aisdlc-90 - x.md')).toBe(false);
    expect(isBacklogTaskFileFor('aisdlc-9', 'backlog/tasks/aisdlc-9.1 - x.md')).toBe(false);
    expect(isBacklogTaskFileFor('aisdlc-9', 'backlog/other/aisdlc-9 - x.md')).toBe(false);
    expect(isBacklogTaskFileFor('aisdlc-9', 'docs/backlog/tasks/aisdlc-9 - x.md')).toBe(false);
  });
});

describe('readFileFromMain + readTaskPrefix + taskFileOnMain (GitHub is authoritative)', () => {
  it('reads main through the contents API with the raw media type (no local git)', async () => {
    const { runner, calls } = makeFakeRunner({ 'contents/a/b.yaml': { stdout: 'text' } });
    expect(await readFileFromMain('org/repo', MAIN_SHA, 'a/b.yaml', runner)).toBe('text');
    expect(calls).toEqual([
      {
        command: 'gh',
        args: [
          'api',
          '-H',
          'Accept: application/vnd.github.raw',
          `repos/org/repo/contents/a/b.yaml?ref=${MAIN_SHA}`,
        ],
      },
    ]);
  });

  it('returns null on any gh failure or an empty body (fail closed)', async () => {
    const f = makeFakeRunner({ 'contents/': { code: 1, stderr: 'HTTP 404' } });
    expect(await readFileFromMain('org/repo', MAIN_SHA, 'a', f.runner)).toBeNull();
    const e = makeFakeRunner({ 'contents/': { stdout: '  \n' } });
    expect(await readFileFromMain('org/repo', MAIN_SHA, 'a', e.runner)).toBeNull();
  });

  it('reads task_prefix from backlog/config.yml and defaults to AISDLC', async () => {
    const ok = makeFakeRunner({ 'config.yml': { stdout: "x: 1\ntask_prefix: 'PROJ'\n" } });
    expect(await readTaskPrefix('org/repo', MAIN_SHA, ok.runner)).toBe('PROJ');
    const none = makeFakeRunner({ 'config.yml': { stdout: 'x: 1\n' } });
    expect(await readTaskPrefix('org/repo', MAIN_SHA, none.runner)).toBe('AISDLC');
    const missing = makeFakeRunner({ 'config.yml': { code: 1 } });
    expect(await readTaskPrefix('org/repo', MAIN_SHA, missing.runner)).toBe('AISDLC');
  });

  it('finds a task file in backlog/tasks or backlog/completed via the trees API', async () => {
    const h = treeHandlers({ tasks: ['aisdlc-10 - other.md'], completed: ['aisdlc-9 - done.md'] });
    expect(await taskFileOnMain('aisdlc-9', 'org/repo', MAIN_SHA, makeFakeRunner(h).runner)).toBe(
      true,
    );
    expect(await taskFileOnMain('aisdlc-10', 'org/repo', MAIN_SHA, makeFakeRunner(h).runner)).toBe(
      true,
    );
    expect(await taskFileOnMain('aisdlc-11', 'org/repo', MAIN_SHA, makeFakeRunner(h).runner)).toBe(
      false,
    );
    expect(await taskFileOnMain('aisdlc-1', 'org/repo', MAIN_SHA, makeFakeRunner(h).runner)).toBe(
      false,
    );
  });

  it('fails closed on any tree failure, truncation or missing backlog directory', async () => {
    const names = { completed: ['aisdlc-9 - done.md'] };
    for (const dir of ['root', 'backlog', 'tasks', 'completed'] as const) {
      const h = treeHandlers(names, { truncatedDir: dir });
      expect(await taskFileOnMain('aisdlc-9', 'org/repo', MAIN_SHA, makeFakeRunner(h).runner)).toBe(
        false,
      );
    }
    for (const key of [
      `git/trees/${MAIN_SHA} --jq`,
      `git/trees/${SHA_BACKLOG} --jq`,
      `git/trees/${SHA_COMPLETED} --jq`,
    ]) {
      const h = { ...treeHandlers(names), [key]: { code: 1 } };
      expect(await taskFileOnMain('aisdlc-9', 'org/repo', MAIN_SHA, makeFakeRunner(h).runner)).toBe(
        false,
      );
    }
    const garbage = {
      ...treeHandlers(names),
      [`git/trees/${MAIN_SHA} --jq`]: { stdout: 'not json' },
    };
    expect(
      await taskFileOnMain('aisdlc-9', 'org/repo', MAIN_SHA, makeFakeRunner(garbage).runner),
    ).toBe(false);
    const noTree = {
      ...treeHandlers(names),
      [`git/trees/${MAIN_SHA} --jq`]: { stdout: '{"truncated":false}' },
    };
    expect(
      await taskFileOnMain('aisdlc-9', 'org/repo', MAIN_SHA, makeFakeRunner(noTree).runner),
    ).toBe(false);
    const noBacklog = {
      ...treeHandlers(names),
      [`git/trees/${MAIN_SHA} --jq`]: { stdout: '{"truncated":false,"tree":[]}' },
    };
    expect(
      await taskFileOnMain('aisdlc-9', 'org/repo', MAIN_SHA, makeFakeRunner(noBacklog).runner),
    ).toBe(false);
  });

  it('a file (blob) named backlog is not a directory and refuses', async () => {
    const h = {
      ...treeHandlers({ completed: ['aisdlc-9 - done.md'] }),
      [`git/trees/${MAIN_SHA} --jq`]: {
        stdout: JSON.stringify({
          truncated: false,
          tree: [{ path: 'backlog', type: 'blob', sha: SHA_BACKLOG }],
        }),
      },
    };
    expect(await taskFileOnMain('aisdlc-9', 'org/repo', MAIN_SHA, makeFakeRunner(h).runner)).toBe(
      false,
    );
  });

  it('a backlog tree without a tasks directory still checks completed', async () => {
    const h = {
      ...treeHandlers({ completed: ['aisdlc-9 - done.md'] }),
      [`git/trees/${SHA_BACKLOG} --jq`]: {
        stdout: JSON.stringify({
          truncated: false,
          tree: [{ path: 'completed', type: 'tree', sha: SHA_COMPLETED }],
        }),
      },
    };
    expect(await taskFileOnMain('aisdlc-9', 'org/repo', MAIN_SHA, makeFakeRunner(h).runner)).toBe(
      true,
    );
  });
});

describe('evaluatePrTrust (GitHub-derived trust facts)', () => {
  async function trust(
    overrides: Partial<PrSnapshot>,
    opts: {
      authors?: string[];
      tasks?: string[];
      completed?: string[];
      treesFail?: boolean;
      commit?: Partial<ExecResult>;
    } = {},
  ) {
    const { runner, calls } = makeFakeRunner({
      ...(opts.treesFail
        ? { 'git/trees/': { code: 1 } }
        : treeHandlers({
            tasks: opts.tasks ?? ['aisdlc-10 - other.md'],
            completed: opts.completed ?? ['aisdlc-9 - do the thing.md'],
          })),
      'commits/': opts.commit ?? { stdout: '{"author":"operator","committer":"operator"}' },
    });
    const reason = await evaluatePrTrust({
      snapshot: { ...SNAPSHOT, ...overrides },
      mergeAuthors: opts.authors ?? ['operator'],
      repoSlug: 'org/repo',
      taskPrefix: 'AISDLC',
      mainSha: async () => MAIN_SHA,
      runner,
    });
    return { reason, calls };
  }

  it('passes for a same-repo, main-based, allow-listed PR whose task is on main (per GitHub)', async () => {
    const { reason, calls } = await trust({});
    expect(reason).toBeNull();
    expect(calls[0].args.slice(0, 2)).toEqual(['api', `repos/org/repo/git/trees/${MAIN_SHA}`]);
    expect(calls.every((c) => c.command === 'gh')).toBe(true);
  });

  it('refuses a fork PR (isCrossRepository !== false)', async () => {
    expect((await trust({ isCrossRepository: true })).reason).toMatch(/fork/);
  });

  it('refuses an author who is not on the allow-list, and compares logins case-insensitively', async () => {
    expect((await trust({ authorLogin: 'mallory' })).reason).toMatch(/not on the .*mergeAuthors/);
    expect((await trust({ authorLogin: 'OPERATOR' })).reason).toBeNull();
  });

  it('refuses when the allow-list is empty (fail closed), without any call', async () => {
    const { reason, calls } = await trust({}, { authors: [] });
    expect(reason).toMatch(/empty list trusts nobody/);
    expect(calls).toEqual([]);
  });

  it('refuses a non-main base branch', async () => {
    expect((await trust({ baseRefName: 'release/1.x' })).reason).toMatch(/base branch/);
  });

  it('refuses when no backlog task exists on main or in the PR diff', async () => {
    const { reason } = await trust({
      headRefName: 'ai-sdlc/aisdlc-77-nope',
      title: 'x (AISDLC-77)',
    });
    expect(reason).toMatch(/no backlog task file for "aisdlc-77"/);
  });

  it('refuses when the trees API fails (cannot prove the task exists)', async () => {
    expect((await trust({}, { treesFail: true })).reason).toMatch(/no backlog task file/);
  });

  it('refuses when the branch/title carry no task id, a gh-issue style id, or disagree', async () => {
    expect((await trust({ headRefName: 'feature/x', title: 'no id' })).reason).toMatch(
      /no backlog task id/,
    );
    expect((await trust({ headRefName: 'ai-sdlc/gh-issue-12-x', title: 'x' })).reason).toMatch(
      /no backlog task id/,
    );
    expect((await trust({ title: 'x (AISDLC-10)' })).reason).toMatch(/ambiguous task id/);
  });

  it('accepts a task file added by the PR own diff without a trees call', async () => {
    const { reason, calls } = await trust(
      {
        headRefName: 'ai-sdlc/aisdlc-77-new',
        title: 'x (AISDLC-77)',
        files: [{ path: 'backlog/completed/aisdlc-77 - new.md', changeType: 'ADDED' }],
      },
      { tasks: [], completed: [] },
    );
    expect(reason).toBeNull();
    expect(calls.some((c) => String(c.args[1]).includes('git/trees'))).toBe(false);
  });

  it('does not count a task file the PR deletes, nor an unrelated PR file', async () => {
    const base = { headRefName: 'ai-sdlc/aisdlc-77-new', title: 'x (AISDLC-77)' };
    for (const f of [
      { path: 'backlog/tasks/aisdlc-77 - new.md', changeType: 'DELETED' },
      { path: 'src/aisdlc-77 - new.md', changeType: 'ADDED' },
    ]) {
      expect((await trust({ ...base, files: [f] }, { tasks: [], completed: [] })).reason).toMatch(
        /no backlog task file/,
      );
    }
  });

  it('requires the head commit author login (resolved for the exact sha) on the allow-list', async () => {
    const other = await trust(
      {},
      { commit: { stdout: '{"author":"mallory","committer":"operator"}' } },
    );
    expect(other.reason).toMatch(/head commit author "mallory" is not on/);
    const unlinked = await trust(
      {},
      { commit: { stdout: '{"author":null,"committer":"operator"}' } },
    );
    expect(unlinked.reason).toMatch(/not linked to a GitHub account/);
    const failed = await trust({}, { commit: { code: 1 } });
    expect(failed.reason).toMatch(/could not read the head commit author/);
    const upper = await trust({}, { commit: { stdout: '{"author":"OPERATOR","committer":null}' } });
    expect(upper.reason).toBeNull();
  });
});

// ── Native governance resolution ─────────────────────────────────────

describe('decisions-sync author check (AISDLC-928)', () => {
  async function syncTrust(commitStdout: string) {
    const { runner } = makeFakeRunner({ 'commits/': { stdout: commitStdout } });
    return evaluatePrTrust({
      snapshot: { ...SNAPSHOT, headRefName: 'ai-sdlc/decisions-sync' },
      mergeAuthors: ['operator'],
      repoSlug: 'org/repo',
      taskPrefix: 'AISDLC',
      sourceKind: 'decisions-sync',
      mainSha: async () => MAIN_SHA,
      runner,
    });
  }

  it('passes when the head author login is on mergeAuthors', async () => {
    expect(await syncTrust('{"author":"operator","committer":"operator"}')).toBeNull();
  });

  it('refuses an unlinked head author', async () => {
    expect(await syncTrust('{"author":null,"committer":null}')).toMatch(
      /not linked to a GitHub account/,
    );
  });
});

describe('deps source kind trust (AISDLC-1091)', () => {
  async function depsTrust(
    over: Partial<PrSnapshot>,
    commitStdout = '{"author":"dependabot[bot]","committer":"web-flow"}',
  ) {
    const { runner } = makeFakeRunner({ 'commits/': { stdout: commitStdout } });
    return evaluatePrTrust({
      snapshot: {
        ...SNAPSHOT,
        authorLogin: 'dependabot[bot]',
        headRefName: 'dependabot/npm_and_yarn/foo-1.2.3',
        ...over,
      },
      mergeAuthors: ['operator'],
      repoSlug: 'org/repo',
      taskPrefix: 'AISDLC',
      sourceKind: 'deps',
      mainSha: async () => MAIN_SHA,
      runner,
    });
  }

  it('is a trusted source kind', () => {
    expect(isTrustedSourceKind('deps')).toBe(true);
  });

  it('accepts a dependabot PR on a dependabot/ branch', async () => {
    expect(await depsTrust({})).toBeNull();
  });

  it('refuses a non-dependabot author on a dependabot/ branch', async () => {
    expect(await depsTrust({ authorLogin: 'mallory' })).toMatch(/not a dependabot PR/);
  });

  it('refuses a dependabot author on a non-dependabot/ branch', async () => {
    expect(await depsTrust({ headRefName: 'feat/x' })).toMatch(/not a dependabot PR/);
  });

  it('refuses a non-dependabot head-commit author', async () => {
    expect(await depsTrust({}, '{"author":"mallory","committer":"mallory"}')).toMatch(
      /head commit author "mallory"/,
    );
  });
});

describe('envelope source kind trust (AISDLC-1548, DEC-0475)', () => {
  const ENV_FILE = '.ai-sdlc/attestations/mcp-server-0.51.0.dsse.json';
  async function envTrust(over: Partial<PrSnapshot>, authors = ['operator']) {
    // The head commit author is unlinked, as for release-bot@ai-sdlc.io; it must not matter.
    const { runner } = makeFakeRunner({
      'commits/': { stdout: '{"author":null,"committer":null}' },
    });
    return evaluatePrTrust({
      snapshot: {
        ...SNAPSHOT,
        headRefName: 'ai-sdlc/mcp-envelope-0.51.0',
        title: 'chore: sign mcp-server 0.51.0 envelope',
        files: [{ path: ENV_FILE, changeType: 'ADDED' }],
        ...over,
      },
      mergeAuthors: authors,
      repoSlug: 'org/repo',
      taskPrefix: 'AISDLC',
      sourceKind: 'envelope',
      mainSha: async () => MAIN_SHA,
      runner,
    });
  }

  it('is a trusted source kind', () => {
    expect(isTrustedSourceKind('envelope')).toBe(true);
  });

  it('accepts a #3396-shaped PR with an unlinked head commit author', async () => {
    expect(await envTrust({})).toBeNull();
  });

  it('refuses a second file in the diff', async () => {
    const r = await envTrust({
      files: [
        { path: ENV_FILE, changeType: 'ADDED' },
        { path: 'README.md', changeType: 'MODIFIED' },
      ],
    });
    expect(r).toMatch(/exactly one file/);
  });

  it('refuses a version mismatch between branch and file', async () => {
    const r = await envTrust({
      files: [{ path: '.ai-sdlc/attestations/mcp-server-0.50.0.dsse.json', changeType: 'ADDED' }],
    });
    expect(r).toMatch(/exactly one file/);
  });

  it('refuses a deleted file and a non-envelope branch', async () => {
    expect(await envTrust({ files: [{ path: ENV_FILE, changeType: 'DELETED' }] })).toMatch(
      /exactly one file/,
    );
    expect(await envTrust({ headRefName: 'ai-sdlc/mcp-envelope-latest' })).toMatch(
      /ai-sdlc\/mcp-envelope-<semver>/,
    );
  });

  it('refuses a non-allow-listed PR author', async () => {
    expect(await envTrust({ authorLogin: 'mallory' })).toMatch(/not on the .*mergeAuthors/);
  });

  it('refuses a fork', async () => {
    expect(await envTrust({ isCrossRepository: true })).toMatch(/fork/);
  });

  it('refuses a non-main base', async () => {
    expect(await envTrust({ baseRefName: 'release/1.x' })).toMatch(/base branch/);
  });

  it('keeps refusing an unlinked head commit author on the task lane (regression)', async () => {
    const { runner } = makeFakeRunner({
      ...treeHandlers({ tasks: ['aisdlc-9 - x.md'], completed: [] }),
      'commits/': { stdout: '{"author":null,"committer":null}' },
    });
    const r = await evaluatePrTrust({
      snapshot: SNAPSHOT,
      mergeAuthors: ['operator'],
      repoSlug: 'org/repo',
      taskPrefix: 'AISDLC',
      sourceKind: 'backlog',
      mainSha: async () => MAIN_SHA,
      runner,
    });
    expect(r).toMatch(/not linked to a GitHub account/);
  });
});

describe('deps follow-up commit rule (AISDLC-1548, DEC-0475)', () => {
  const BOT = 'a'.repeat(40);
  const FOLLOW = 'b'.repeat(40);
  async function followUp(
    commits: Array<{ sha: string; author: string | null }>,
    files: Record<string, string[]>,
    headAuthor: string | null = 'deefactorial',
  ) {
    const handlers: Record<string, Partial<ExecResult>> = {};
    for (const [sha, names] of Object.entries(files)) {
      handlers[`commits/${sha} --jq [.files`] = { stdout: JSON.stringify(names) };
    }
    handlers['pulls/3366/commits'] = {
      stdout: commits.map((c) => JSON.stringify(c)).join('\n'),
    };
    handlers['commits/'] = {
      stdout: JSON.stringify({ author: headAuthor, committer: headAuthor }),
    };
    const { runner } = makeFakeRunner(handlers);
    return evaluatePrTrust({
      snapshot: {
        ...SNAPSHOT,
        authorLogin: 'dependabot[bot]',
        headRefName: 'dependabot/go_modules/sdk-go/operator/x-1',
      },
      mergeAuthors: ['deefactorial'],
      repoSlug: 'org/repo',
      taskPrefix: 'AISDLC',
      sourceKind: 'deps',
      prNumber: 3366,
      mainSha: async () => MAIN_SHA,
      runner,
    });
  }
  const stack = [
    { sha: BOT, author: 'dependabot[bot]' },
    { sha: FOLLOW, author: 'deefactorial' },
  ];

  it('accepts a dependabot commit then an allow-listed go.mod/go.sum commit (#3366)', async () => {
    expect(
      await followUp(stack, { [FOLLOW]: ['sdk-go/operator/go.mod', 'sdk-go/operator/go.sum'] }),
    ).toBeNull();
  });

  it('refuses a follow-up commit by a non-allow-listed author, naming the commit', async () => {
    const r = await followUp(
      [stack[0]!, { sha: FOLLOW, author: 'mallory' }],
      { [FOLLOW]: ['go.mod'] },
      'mallory',
    );
    expect(r).toMatch(/bbbbbbbbbbbb author "mallory" is not on/);
  });

  it('refuses a follow-up commit touching package.json or a .go file, naming the file', async () => {
    expect(await followUp(stack, { [FOLLOW]: ['go.mod', 'package.json'] })).toMatch(
      /bbbbbbbbbbbb touches "package.json"/,
    );
    expect(await followUp(stack, { [FOLLOW]: ['sdk-go/operator/main.go'] })).toMatch(
      /touches "sdk-go\/operator\/main.go"/,
    );
  });

  it('refuses a commit list that cannot be read, or has no dependabot commit', async () => {
    expect(
      await followUp([{ sha: FOLLOW, author: 'deefactorial' }], { [FOLLOW]: ['go.mod'] }),
    ).toMatch(/no dependabot commit/);
    expect(await followUp(stack, {})).toMatch(/could not read the files/);
  });
});

describe('resolveGovernanceFromYaml (native)', () => {
  it('fails closed to strict with no authors when the block is absent', () => {
    // Strict everywhere except allowForcePush, which defaults to lease-on-own-branch (AISDLC-710).
    expect(resolveGovernanceFromYaml('spec:\n  role: x\n')).toEqual({
      policy: { ...STRICT_DEFAULTS, allowForcePush: true },
      mergeAuthors: [],
    });
    expect(parseGovernanceBlock('spec:\n  role: x\n')).toBeNull();
  });

  it('reads allowMerge, preset and the allow-list (block and inline lists, comments)', () => {
    const block =
      'spec:\n  governance:\n    allowMerge: onGreenClean\n    # note\n    mergeAuthors:\n      - octocat # me\n      - "Hub-Bot9"\n    allowResetHard: true\n  other: 1\n';
    const r = resolveGovernanceFromYaml(block);
    expect(r.policy.allowMerge).toBe('onGreenClean');
    expect(r.policy.allowResetHard).toBe(true);
    expect(r.mergeAuthors).toEqual(['octocat', 'Hub-Bot9']);
    const inline =
      'governance:\n  preset: operator-trusted\n  mergeAuthors: [a1, b-2]\n  allowForcePush: leaseOnOwnBranch\n';
    const i = resolveGovernanceFromYaml(inline);
    expect(i.policy.allowMerge).toBe('onGreenClean');
    expect(i.policy.allowForcePush).toBe(true);
    expect(i.mergeAuthors).toEqual(['a1', 'b-2']);
    expect(
      resolveGovernanceFromYaml('governance:\n  allowForcePush: never\n').policy.allowForcePush,
    ).toBe(false);
    // Present-but-malformed fails closed to never, including a non-comment value on the key line.
    for (const y of [
      'governance:\n  allowForcePush: bogus\n',
      'governance:\n  allowForcePush:\n',
      'governance: {allowForcePush: true}\n',
    ]) {
      expect(resolveGovernanceFromYaml(y).policy.allowForcePush, y).toBe(false);
    }
    expect(
      resolveGovernanceFromYaml('governance: # c\n  allowMerge: never\n').policy.allowForcePush,
    ).toBe(true);
  });

  it('ignores malformed values and drops malformed or duplicate logins', () => {
    const r = resolveGovernanceFromYaml(
      'governance:\n  allowMerge: always\n  preset: nope\n  allowResetHard: maybe\n  mergeAuthors: [ok, OK, -bad, bad-, a--b, "x y", ' +
        'z'.repeat(40) +
        ']\n  operational:\n    - requeue\n  mergeAuthorsScalar: x\n',
    );
    expect(r.policy).toEqual({ ...STRICT_DEFAULTS, allowForcePush: true });
    expect(r.mergeAuthors).toEqual(['ok']);
    expect(
      resolveGovernanceFromYaml('governance:\n  mergeAuthors: octocat\n').mergeAuthors,
    ).toEqual(['octocat']);
    expect(resolveGovernanceFromYaml('governance:\n  mergeAuthors:\n').mergeAuthors).toEqual([]);
  });

  it('agrees with the plugin resolver on policy and allow-list for the same text', () => {
    const require = createRequire(import.meta.url);
    const plugin = require(
      join(__dirname, '..', '..', '..', 'ai-sdlc-plugin', 'hooks', 'lib', 'governance-resolver.js'),
    ) as {
      resolveGovernanceFromYaml(t: string): GovernancePolicy;
      resolveMergeAuthorsFromYaml(t: string): string[];
    };
    for (const yaml of [
      '',
      GREEN_YAML,
      NEVER_YAML,
      'governance:\n  preset: operator-trusted\n  allowMerge: never\n',
      'governance:\n  allowForcePush: true\n  allowBranchDelete: true\n  mergeAuthors:\n    - a\n    - A\n    - b-c\n',
      'governance:\n  allowMerge: bogus\n  mergeAuthors: [-x, y]\n',
      'governance:\n  allowForcePush: bogus\n',
      'governance:\n  allowForcePush:\n  allowMerge: onGreenClean\n',
      'governance: {allowForcePush: true}\n',
      'governance: # c\n  allowForcePush: never\n',
    ]) {
      const native = resolveGovernanceFromYaml(yaml);
      expect(native.policy).toEqual(plugin.resolveGovernanceFromYaml(yaml));
      expect(native.mergeAuthors).toEqual(plugin.resolveMergeAuthorsFromYaml(yaml));
    }
  });
});

// ── Verified main checkout + policy from git ─────────────────────────

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf-8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'T',
      GIT_AUTHOR_EMAIL: 't@example.invalid',
      GIT_COMMITTER_NAME: 'T',
      GIT_COMMITTER_EMAIL: 't@example.invalid',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
    },
  }).trim();
}

/** A repo whose committed policy is `policy`; `refs/remotes/origin/main` points at it. */
function initRepo(root: string, policy: string): void {
  mkdirSync(root, { recursive: true });
  git(['init', '-q', '-b', 'main'], root);
  mkdirSync(join(root, '.ai-sdlc'), { recursive: true });
  writeFileSync(join(root, '.ai-sdlc', 'agent-role.yaml'), policy);
  writeFileSync(join(root, 'README.md'), 'x\n');
  git(['add', '-A'], root);
  git(['commit', '-q', '-m', 'init'], root);
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD'], root);
}

describe('verified main root + policy read from git', () => {
  let base: string;
  let main: string;
  let worktree: string;

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'aisdlc-663-5-root-'));
    main = join(base, 'main');
    initRepo(main, NEVER_YAML);
    worktree = join(main, '.worktrees', 'aisdlc-9');
    git(['worktree', 'add', '-q', '-b', 'ai-sdlc/aisdlc-9-x', worktree], main);
    mkdirSync(join(worktree, 'pipeline-cli'), { recursive: true });
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    removeFixtureDir(base);
  });

  it('resolveTargetRepo: origin slug, explicit --repo, mismatch refusal, non-git fallback', async () => {
    const view = (stdout: string, code = 0) =>
      (async () => ({ code, stdout, stderr: '' })) as unknown as Runner;
    // origin only
    expect(await resolveTargetRepo({ runner: view('org/repo\n'), cwd: '/x' })).toEqual({
      slug: 'org/repo',
      reason: '',
    });
    // no origin and no --repo: refuse
    const none = await resolveTargetRepo({ runner: view('', 1), cwd: '/x' });
    expect(none.slug).toBeNull();
    expect(none.reason).toMatch(/--repo/);
    // non-git cwd + --repo: use it
    expect((await resolveTargetRepo({ runner: view('', 1), cwd: '/x', repo: 'a/b' })).slug).toBe(
      'a/b',
    );
    // matching origin + --repo (case-insensitive)
    expect((await resolveTargetRepo({ runner: view('A/B\n'), cwd: '/x', repo: 'a/b' })).slug).toBe(
      'a/b',
    );
    // cwd origin is another repository: refuse
    const other = await resolveTargetRepo({ runner: view('evil/repo\n'), cwd: '/x', repo: 'a/b' });
    expect(other.slug).toBeNull();
    expect(other.reason).toMatch(/not the PR's repository/);
    // malformed --repo
    expect(
      (await resolveTargetRepo({ runner: view('a/b\n'), cwd: '/x', repo: 'nope' })).slug,
    ).toBeNull();
  });

  // The policy is authoritative from GitHub: a forged local origin/main ref, a worktree
  // copy and an uncommitted edit have no say, and nothing is ever read through local git.
  const apiPolicy = (yaml: string | null) =>
    yaml === null
      ? { ...MAIN_REF, 'contents/.ai-sdlc/agent-role.yaml': { code: 1, stderr: 'HTTP 404' } }
      : { ...MAIN_REF, 'contents/.ai-sdlc/agent-role.yaml': { stdout: yaml } };

  it('API says never: refused even though a forged local origin/main and worktree copy say onGreenClean', async () => {
    writeFileSync(join(main, '.ai-sdlc', 'agent-role.yaml'), GREEN_YAML);
    git(['commit', '-qam', 'forged grant'], main);
    git(['update-ref', 'refs/remotes/origin/main', 'HEAD'], main);
    writeFileSync(join(worktree, '.ai-sdlc', 'agent-role.yaml'), GREEN_YAML);
    const { runner, calls } = makeFakeRunner(apiPolicy(NEVER_YAML));
    const result = await runMergeIfEligible({
      prNumber: 9,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: main,
      runner,
    });
    expect(result.eligibility.eligible).toBe(false);
    expect(result.eligibility.reason).toMatch(/governance\.allowMerge is never/);
    expect(calls).toHaveLength(2); // main ref + API policy read; no git, no PR read
    expect(calls[0].command).toBe('gh');
  });

  it('API says onGreenClean: honoured even though local refs and files say never', async () => {
    const { runner } = makeFakeRunner({ ...apiPolicy(GREEN_YAML), 'gh pr view': { code: 1 } });
    const result = await runMergeIfEligible({
      prNumber: 9,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: main,
      runner,
    });
    expect(result.eligibility.reason).toMatch(/could not read the PR/);
  });

  it('an API failure (404, error, empty body) refuses and spends no PR call', async () => {
    for (const handlers of [
      apiPolicy(null),
      { ...MAIN_REF, 'contents/.ai-sdlc/agent-role.yaml': { stdout: '' } },
    ]) {
      const { runner, calls } = makeFakeRunner(handlers);
      const result = await runMergeIfEligible({
        prNumber: 9,
        sourceKind: 'backlog',
        repoSlug: 'org/repo',
        repoRoot: main,
        runner,
      });
      expect(result.eligibility.reason).toMatch(
        /could not read \.ai-sdlc\/agent-role\.yaml from main/,
      );
      expect(result.eligibility.reason).toMatch(
        /first pull request that adds \.ai-sdlc\/ is merged by a person/,
      );
      expect(result.eligibility.reason).toMatch(
        /^could not read \.ai-sdlc\/agent-role\.yaml from main/,
      );
      expect(calls).toHaveLength(2);
    }
  });

  it('mergeAuthors come only from the API copy, never from a local file', async () => {
    writeFileSync(
      join(main, '.ai-sdlc', 'agent-role.yaml'),
      'governance:\n  allowMerge: onGreenClean\n  mergeAuthors: [mallory]\n',
    );
    const { runner } = makeFakeRunner({
      ...apiPolicy(GREEN_YAML), // allow-list: operator only
      'gh pr view 42': { stdout: prView({ author: { login: 'mallory' } }) },
    });
    const result = await runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: main,
      runner,
      taskPrefix: 'AISDLC',
    });
    expect(result.eligibility.reason).toMatch(/"mallory" is not on the/);
  });

  it('a revocation on main applies on the very next run (no local fetch involved)', async () => {
    let policy = GREEN_YAML;
    const runner: Runner = async (_c, args) => {
      if (String(args.join(' ')).includes('git/ref/heads/main')) {
        return { stdout: MAIN_REF['git/ref/heads/main'].stdout ?? '', stderr: '', code: 0 };
      }
      if (String(args.join(' ')).includes('contents/.ai-sdlc/agent-role.yaml')) {
        return { stdout: policy, stderr: '', code: 0 };
      }
      return { stdout: '', stderr: 'x', code: 1 }; // PR read fails -> proves the grant was honoured
    };
    const run = () =>
      runMergeIfEligible({
        prNumber: 9,
        sourceKind: 'backlog',
        repoSlug: 'org/repo',
        repoRoot: main,
        runner,
      });
    expect((await run()).eligibility.reason).toMatch(/could not read the PR/);
    policy = NEVER_YAML;
    expect((await run()).eligibility.reason).toMatch(/governance\.allowMerge is never/);
  });
});

describe('runMergeIfEligible — hardened trust + head pin', () => {
  const ALL_OK: Record<string, Partial<ExecResult>> = {
    'gh pr view 42': { stdout: prView() },
    ...MAIN_REF,
    ...CLEAN_FILES,
    'gh pr checks 42 --required': { stdout: JSON.stringify([{ name: 'ci', state: 'SUCCESS' }]) },
    ...COMMIT_OPERATOR,
    ...shaChecks(HEAD_A, [['ci', 'completed', 'success']]),
    'gh pr merge 42': {},
  };

  function run(
    handlers: Record<string, Partial<ExecResult> | Error>,
    extra: Partial<RunMergeIfEligibleOptions> = {},
  ) {
    const fake = makeFakeRunner(handlers);
    const promise = runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner: fake.runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
      ...extra,
    });
    return { promise, calls: fake.calls };
  }
  const mergeCalls = (calls: RecordedCall[]) => calls.filter((c) => c.args.includes('merge'));

  it('refuses under strict policy / untrusted sourceKind / no root / unreadable policy, spending no gh call', async () => {
    for (const extra of [
      { policyYaml: NEVER_YAML },
      { sourceKind: 'gh-issue' as const },
      { repoRoot: null, rootRefusal: 'because' },
      { policyYaml: null },
    ]) {
      const { promise, calls } = run({}, extra);
      const r = await promise;
      expect(r.eligibility.eligible).toBe(false);
      expect(r.merged).toBe(false);
      expect(calls).toEqual([]);
    }
    const noRoot = await run({}, { repoRoot: null, rootRefusal: 'because' }).promise;
    expect(noRoot.eligibility.reason).toMatch(/target repository.*because/);
    expect(noRoot.policy).toEqual(STRICT_DEFAULTS);
  });

  it('resolves main to one SHA, then reads the policy at that SHA via the contents API', async () => {
    const { promise, calls } = run(
      { ...ALL_OK, 'contents/.ai-sdlc/agent-role.yaml': { stdout: GREEN_YAML } },
      { policyYaml: undefined },
    );
    expect((await promise).merged).toBe(true);
    expect(calls[0].args).toEqual([
      'api',
      'repos/org/repo/git/ref/heads/main',
      '--jq',
      '{type: .object.type, sha: .object.sha}',
    ]);
    expect(calls[1]).toEqual({
      command: 'gh',
      args: [
        'api',
        '-H',
        'Accept: application/vnd.github.raw',
        `repos/org/repo/contents/.ai-sdlc/agent-role.yaml?ref=${MAIN_SHA}`,
      ],
    });
    expect(calls.every((c) => c.command === 'gh')).toBe(true);
  });

  it('reads the task prefix from main via GitHub when not injected', async () => {
    const { promise, calls } = run(
      { ...ALL_OK, 'contents/backlog/config.yml': { stdout: 'task_prefix: AISDLC\n' } },
      { taskPrefix: undefined },
    );
    expect((await promise).merged).toBe(true);
    expect(calls.some((c) => String(c.args.at(-1)).includes('contents/backlog/config.yml'))).toBe(
      true,
    );
  });

  it('merges when green + CLEAN + trusted, pinned to the head commit, in the expected order', async () => {
    const { promise, calls } = run(ALL_OK);
    const r = await promise;
    expect(r.eligibility.eligible).toBe(true);
    expect(r.merged).toBe(true);
    expect(mergeCalls(calls)[0].args).toEqual(
      expect.arrayContaining(['--match-head-commit', HEAD_A, '--squash']),
    );
    const label = (c: RecordedCall) =>
      c.args[0] === 'api'
        ? String(c.args[1])
            .replace(/^repos\/org\/repo\//, '')
            .split('?')[0]
        : c.args.slice(0, 2).join(' ');
    expect(calls.map(label)).toEqual([
      'pr view',
      `commits/${HEAD_A}`,
      'git/ref/heads/main',
      `compare/${MAIN_SHA}...${HEAD_A}`,
      'pr checks',
      `commits/${HEAD_A}/check-runs`,
      `commits/${HEAD_A}/status`,
      'pr view',
      'pr merge',
    ]);
  });

  it('merges the #3126 shape: a superseded cancelled gate run does not block (AISDLC-1462)', async () => {
    const { promise } = run({
      ...ALL_OK,
      'gh pr checks 42 --required': {
        stdout: JSON.stringify([
          { name: 'ai-sdlc/pr-ready', state: 'SUCCESS' },
          { name: 'Backlog Drift', state: 'SUCCESS' },
        ]),
      },
      ...supersededShape([...RUN_A_CANCELLED, ...RUN_B_GREEN], TWO_GATE_RUNS),
    });
    const r = await promise;
    expect(r.eligibility.reason).not.toMatch(/not green/);
    expect(r.merged).toBe(true);
  });

  it('refuses a fork PR, the wrong author, an empty allow-list, a non-main base and a missing task', async () => {
    const cases: Array<[Record<string, unknown>, Partial<RunMergeIfEligibleOptions>, RegExp]> = [
      [{ isCrossRepository: true }, {}, /fork/],
      [{ author: { login: 'mallory' } }, {}, /"mallory" is not on the/],
      [{}, { policyYaml: 'governance:\n  allowMerge: onGreenClean\n' }, /mergeAuthors/],
      [{ baseRefName: 'dev' }, {}, /base branch is "dev"/],
      [{ files: [] }, {}, /no backlog task file for "aisdlc-9"/],
    ];
    for (const [pr, extra, re] of cases) {
      const { promise, calls } = run(
        { ...ALL_OK, 'gh pr view 42': { stdout: prView(pr) }, ...treeHandlers({}) },
        extra,
      );
      const r = await promise;
      expect(r.eligibility.reason).toMatch(re);
      expect(r.merged).toBe(false);
      expect(mergeCalls(calls)).toEqual([]);
    }
  });

  it('merges when the task exists on main per GitHub (not in the PR diff)', async () => {
    const { promise } = run({
      ...ALL_OK,
      'gh pr view 42': { stdout: prView({ files: [] }) },
      ...treeHandlers({ completed: ['aisdlc-9 - do the thing.md'] }),
    });
    expect((await promise).merged).toBe(true);
  });

  it('refuses when the PR cannot be read in one call', async () => {
    const { promise } = run({ 'gh pr view 42': { code: 1, stderr: 'nope' } });
    expect((await promise).eligibility.reason).toMatch(/could not read the PR/);
  });

  it('refuses when the head commit author is not allow-listed (and spends no checks call)', async () => {
    const { promise, calls } = run({
      ...ALL_OK,
      [`commits/${HEAD_A} --jq {author`]: { stdout: '{"author":"mallory","committer":"operator"}' },
    });
    const r = await promise;
    expect(r.eligibility.reason).toMatch(/head commit author "mallory"/);
    expect(calls.some((c) => c.args.includes('checks'))).toBe(false);
    expect(mergeCalls(calls)).toEqual([]);
  });

  it('evaluates REQUIRED checks against the head commit: a green current-head report does not hide a failing sha', async () => {
    const { promise, calls } = run({
      ...ALL_OK,
      ...shaChecks(HEAD_A, [['ci', 'completed', 'failure']]),
    });
    const r = await promise;
    expect(r.eligibility.reason).toMatch(/ci=FAILURE/);
    expect(mergeCalls(calls)).toEqual([]);
  });

  it('a required context with no result for the head commit is MISSING and refuses', async () => {
    const { promise } = run({
      ...ALL_OK,
      ...shaChecks(HEAD_A, [['other', 'completed', 'success']]),
    });
    expect((await promise).eligibility.reason).toMatch(/ci=MISSING/);
  });

  it('refuses when the head-commit checks fetch fails or returns malformed output', async () => {
    const failed = await run({ ...ALL_OK, [`commits/${HEAD_A}/status`]: { code: 1 } }).promise;
    expect(failed.eligibility.reason).toMatch(/fetch itself failed\/errored/);
    const garbage = await run({
      ...ALL_OK,
      [`commits/${HEAD_A}/check-runs`]: { stdout: 'not json' },
    }).promise;
    expect(garbage.eligibility.reason).toMatch(/fetch itself failed\/errored/);
  });

  it('no required contexts: every check run and status of the head commit must be green (fallback)', async () => {
    const base = {
      ...ALL_OK,
      'gh pr checks 42 --required': { stdout: '[]' },
    };
    const ok = await run({
      ...base,
      ...shaChecks(
        HEAD_A,
        [
          ['ci', 'completed', 'success'],
          ['lint', 'completed', 'neutral'],
          ['skipped-job', 'completed', 'skipped'],
        ],
        [['legacy', 'success']],
      ),
    }).promise;
    expect(ok.eligibility.reason).toMatch(/check-run fallback/);
    expect(ok.merged).toBe(true);
    // A real no-branch-protection repo: gh exits 1 with the sentinel.
    const sentinel = await run({
      ...base,
      'gh pr checks 42 --required': {
        code: 1,
        stderr: "no required checks reported on the 'main' branch",
      },
    }).promise;
    expect(sentinel.merged).toBe(true);
    for (const [runs, statuses, re] of [
      [[['ci', 'completed', 'failure']], [], /ci=FAILURE/],
      [[['ci', 'in_progress', null]], [], /ci=PENDING/],
      [[['ci', 'completed', 'success']], [['legacy', 'failure']], /legacy=FAILURE/],
      [[], [], /no branch-protection required contexts AND no/],
    ] as Array<[Run[], Array<[string, string]>, RegExp]>) {
      const r = await run({ ...base, ...shaChecks(HEAD_A, runs, statuses) }).promise;
      expect(r.eligibility.reason).toMatch(re);
      expect(r.merged).toBe(false);
    }
  });

  it('a failed REQUIRED-checks fetch refuses without falling back to head-commit check runs', async () => {
    const { promise, calls } = run({
      ...ALL_OK,
      'gh pr checks 42 --required': { code: 1, stderr: 'gh: authentication required' },
    });
    const r = await promise;
    expect(r.eligibility.reason).toMatch(/fetch itself failed\/errored/);
    expect(calls.some((c) => String(c.args[1]).includes('/check-runs'))).toBe(false);
  });

  it('head moved between check and merge: refuses, never calls the merge', async () => {
    let views = 0;
    const calls: RecordedCall[] = [];
    const delegate = makeFakeRunner({ ...ALL_OK, 'gh pr view 42': { stdout: prView() } }).runner;
    const runner: Runner = async (command, args, o) => {
      calls.push({ command, args });
      if (args[1] === 'view') {
        views += 1;
        return {
          stdout: prView({ headRefOid: views === 1 ? HEAD_A : HEAD_B }),
          stderr: '',
          code: 0,
        };
      }
      return delegate(command, args, o);
    };
    const r = await runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
    });
    expect(r.merged).toBe(false);
    expect(r.eligibility.reason).toMatch(/head moved from a{40} to b{40}/);
    expect(mergeCalls(calls)).toEqual([]);
  });

  it('head moved after the re-read (GitHub refuses the pinned merge): fails closed with a clear reason', async () => {
    const { promise } = run({
      ...ALL_OK,
      'gh pr merge 42': { code: 1, stderr: 'Head branch was modified. Review and try again.' },
    });
    const r = await promise;
    expect(r.merged).toBe(false);
    expect(r.eligibility.eligible).toBe(false);
    expect(r.eligibility.reason).toMatch(/refused by GitHub.*Head branch was modified/);
  });

  it('refuses when the pre-merge re-read fails or the PR is no longer CLEAN', async () => {
    for (const [second, re] of [
      [{ code: 1, stdout: '' }, /could not re-read the PR/],
      [{ code: 0, stdout: prView({ mergeStateStatus: 'BEHIND' }) }, /BEHIND.*pre-merge re-read/],
    ] as Array<[Partial<ExecResult>, RegExp]>) {
      let views = 0;
      const delegate = makeFakeRunner(ALL_OK).runner;
      const runner: Runner = async (c, a, o) => {
        if (a[1] === 'view') {
          views += 1;
          return views === 1
            ? { stdout: prView(), stderr: '', code: 0 }
            : { stdout: '', stderr: '', code: 0, ...second };
        }
        return delegate(c, a, o);
      };
      const r = await runMergeIfEligible({
        prNumber: 42,
        sourceKind: 'backlog',
        repoSlug: 'org/repo',
        repoRoot: '/unused',
        runner,
        policyYaml: GREEN_YAML,
        taskPrefix: 'AISDLC',
      });
      expect(r.merged).toBe(false);
      expect(r.eligibility.reason).toMatch(re);
    }
  });

  it('refuses a non-CLEAN merge state and dry-run never re-reads or merges', async () => {
    const dirty = await run({
      ...ALL_OK,
      'gh pr view 42': { stdout: prView({ mergeStateStatus: 'DIRTY' }) },
    }).promise;
    expect(dirty.eligibility.reason).toMatch(/DIRTY/);
    const { promise, calls } = run(ALL_OK, { dryRun: true });
    const r = await promise;
    expect(r.eligibility.eligible).toBe(true);
    expect(r.merged).toBe(false);
    expect(calls.filter((c) => c.args[1] === 'view')).toHaveLength(1);
    expect(mergeCalls(calls)).toEqual([]);
  });
});

describe('runMergeIfEligible — arm mode (same gate, no green requirement)', () => {
  const ARM_OK: Record<string, Partial<ExecResult>> = {
    'gh pr view 42': { stdout: prView() },
    ...MAIN_REF,
    ...CLEAN_FILES,
    ...COMMIT_OPERATOR,
    'gh pr merge 42': {},
  };

  function runArm(
    handlers: Record<string, Partial<ExecResult> | Error>,
    extra: Partial<RunMergeIfEligibleOptions> = {},
  ) {
    const fake = makeFakeRunner(handlers);
    const promise = runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner: fake.runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
      mode: 'arm',
      ...extra,
    });
    return { promise, calls: fake.calls };
  }
  const armCalls = (calls: RecordedCall[]) => calls.filter((c) => c.args.includes('--auto'));

  it('arms with --auto and --match-head-commit for the checked head, without any checks fetch', async () => {
    const { promise, calls } = runArm(ARM_OK);
    const r = await promise;
    expect(r).toMatchObject({ armed: true, merged: false, dryRun: false });
    expect(r.eligibility.eligible).toBe(true);
    expect(armCalls(calls)[0].args).toEqual([
      'pr',
      'merge',
      '42',
      '--auto',
      '--squash',
      '--match-head-commit',
      HEAD_A,
      '--repo',
      'org/repo',
    ]);
    expect(
      calls.some((c) => c.args.includes('checks') || String(c.args[1]).includes('/check-runs')),
    ).toBe(false);
  });

  it('refuses under strict policy / untrusted sourceKind / no root without spending a gh call', async () => {
    for (const extra of [
      { policyYaml: NEVER_YAML },
      { sourceKind: 'gh-issue' as const },
      { repoRoot: null },
    ]) {
      const { promise, calls } = runArm({}, extra);
      const r = await promise;
      expect(r.eligibility.eligible).toBe(false);
      expect(r.armed).toBeFalsy();
      expect(calls).toEqual([]);
    }
  });

  it('applies the same trust checks as merge mode: fork, author, base, task, head commit author', async () => {
    const cases: Array<[Record<string, Partial<ExecResult>>, RegExp]> = [
      [{ 'gh pr view 42': { stdout: prView({ isCrossRepository: true }) } }, /fork/],
      [{ 'gh pr view 42': { stdout: prView({ author: { login: 'mallory' } }) } }, /"mallory"/],
      [{ 'gh pr view 42': { stdout: prView({ baseRefName: 'dev' }) } }, /base branch is "dev"/],
      [
        { 'gh pr view 42': { stdout: prView({ files: [] }) }, ...treeHandlers({}) },
        /no backlog task file/,
      ],
      [
        { [`commits/${HEAD_A} --jq {author`]: { stdout: '{"author":"mallory","committer":null}' } },
        /head commit author "mallory"/,
      ],
    ];
    for (const [patch, re] of cases) {
      const { promise, calls } = runArm({ ...ARM_OK, ...patch });
      const r = await promise;
      expect(r.eligibility.reason).toMatch(re);
      expect(r.armed).toBeFalsy();
      expect(armCalls(calls)).toEqual([]);
    }
    const noList = await runArm(ARM_OK, { policyYaml: 'governance:\n  allowMerge: onGreenClean\n' })
      .promise;
    expect(noList.eligibility.reason).toMatch(/empty list trusts nobody/);
  });

  it('head moved between the trust checks and the arm: refuses, never arms', async () => {
    let views = 0;
    const calls: RecordedCall[] = [];
    const delegate = makeFakeRunner(ARM_OK).runner;
    const runner: Runner = async (command, args, o) => {
      calls.push({ command, args });
      if (args[1] === 'view') {
        views += 1;
        return {
          stdout: prView({ headRefOid: views === 1 ? HEAD_A : HEAD_B }),
          stderr: '',
          code: 0,
        };
      }
      return delegate(command, args, o);
    };
    const r = await runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
      mode: 'arm',
    });
    expect(r.armed).toBeFalsy();
    expect(r.eligibility.reason).toMatch(/head moved from a{40} to b{40}/);
    expect(armCalls(calls)).toEqual([]);
  });

  it('refuses when the pre-arm re-read fails, or GitHub refuses the arm', async () => {
    let views = 0;
    const delegate = makeFakeRunner(ARM_OK).runner;
    const runner: Runner = async (c, a, o) => {
      if (a[1] === 'view') {
        views += 1;
        return views === 1
          ? { stdout: prView(), stderr: '', code: 0 }
          : { stdout: '', stderr: 'x', code: 1 };
      }
      return delegate(c, a, o);
    };
    const failedReread = await runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
      mode: 'arm',
    });
    expect(failedReread.eligibility.reason).toMatch(
      /could not re-read the PR immediately before arming/,
    );
    const refused = await runArm({
      ...ARM_OK,
      'gh pr merge 42': { code: 1, stderr: 'auto merge is not allowed for this repository' },
    }).promise;
    expect(refused.armed).toBeFalsy();
    expect(refused.eligibility.eligible).toBe(false);
    expect(refused.eligibility.reason).toMatch(
      /arming auto-merge was refused by GitHub.*not allowed/,
    );
  });

  it('dry-run evaluates the trust checks but never re-reads or arms', async () => {
    const { promise, calls } = runArm(ARM_OK, { dryRun: true });
    const r = await promise;
    expect(r).toMatchObject({ dryRun: true, merged: false });
    expect(r.armed).toBeFalsy();
    expect(r.eligibility.eligible).toBe(true);
    expect(calls.filter((c) => c.args[1] === 'view')).toHaveLength(1);
    expect(armCalls(calls)).toEqual([]);
  });
});

describe('resolveMainSha', () => {
  it('returns the commit SHA of the main BRANCH ref', async () => {
    const { runner, calls } = makeFakeRunner(MAIN_REF);
    expect(await resolveMainSha('org/repo', runner)).toBe(MAIN_SHA);
    expect(calls[0].args[1]).toBe('repos/org/repo/git/ref/heads/main');
  });

  it('fails closed on errors, non-commit objects, bad SHAs and garbage', async () => {
    for (const handler of [
      { code: 1, stderr: 'HTTP 404' },
      { stdout: JSON.stringify({ type: 'tag', sha: MAIN_SHA }) },
      { stdout: JSON.stringify({ type: 'commit', sha: 'main' }) },
      { stdout: JSON.stringify({ type: 'commit' }) },
      { stdout: 'not json' },
    ]) {
      const { runner } = makeFakeRunner({ 'git/ref/heads/main': handler });
      expect(await resolveMainSha('org/repo', runner)).toBeNull();
    }
  });
});

describe('one consistent main commit for every read', () => {
  const TAG_TRAP = {
    // What the short ref `main` would return if a tag named main shadowed the branch.
    'contents/.ai-sdlc/agent-role.yaml?ref=main': { stdout: NEVER_YAML },
    'contents/backlog/config.yml?ref=main': { stdout: 'task_prefix: EVIL\n' },
    'git/trees/main --jq': { stdout: '{"truncated":false,"tree":[]}' },
  };

  function flow(handlers: Record<string, Partial<ExecResult>>, extra = {}) {
    const fake = makeFakeRunner(handlers);
    const promise = runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner: fake.runner,
      ...extra,
    });
    return { promise, calls: fake.calls };
  }

  const ALL: Record<string, Partial<ExecResult>> = {
    ...TAG_TRAP,
    'gh pr view 42': { stdout: prView({ files: [] }) },
    ...MAIN_REF,
    ...CLEAN_FILES,
    'gh pr checks 42 --required': { stdout: JSON.stringify([{ name: 'ci', state: 'SUCCESS' }]) },
    ...COMMIT_OPERATOR,
    ...shaChecks(HEAD_A, [['ci', 'completed', 'success']]),
    [`contents/.ai-sdlc/agent-role.yaml?ref=${MAIN_SHA}`]: { stdout: GREEN_YAML },
    [`contents/backlog/config.yml?ref=${MAIN_SHA}`]: { stdout: 'task_prefix: AISDLC\n' },
    ...treeHandlers({ completed: ['aisdlc-9 - do the thing.md'] }),
    'gh pr merge 42': {},
  };

  it('a tag named main cannot change the answer: policy, config and task tree come from the branch SHA', async () => {
    const { promise, calls } = flow(ALL);
    const r = await promise;
    expect(r.merged).toBe(true);
    const joined = calls.map((c) => c.args.join(' '));
    expect(joined.filter((l) => l.includes('git/ref/heads/main'))).toHaveLength(1);
    expect(joined.some((l) => l.includes('ref=main') || l.includes('git/trees/main '))).toBe(false);
    for (const l of joined.filter((x) => x.includes('contents/') || x.includes('git/trees/'))) {
      expect(l).toMatch(new RegExp(`${MAIN_SHA}|${SHA_BACKLOG}|${SHA_TASKS}|${SHA_COMPLETED}`));
    }
  });

  it('refuses when main cannot be resolved to a commit (policy, prefix or task tree)', async () => {
    const noRef = { ...ALL, 'git/ref/heads/main': { code: 1, stderr: 'HTTP 404' } };
    const policy = await flow(noRef).promise;
    expect(policy.eligibility.reason).toMatch(
      /could not read \.ai-sdlc\/agent-role\.yaml from main/,
    );
    const prefix = await flow(noRef, { policyYaml: GREEN_YAML }).promise;
    expect(prefix.eligibility.reason).toMatch(/could not resolve the main branch/);
    const tree = await flow(noRef, { policyYaml: GREEN_YAML, taskPrefix: 'AISDLC' }).promise;
    expect(tree.eligibility.reason).toMatch(/could not resolve the main branch/);
    expect(tree.merged).toBe(false);
  });
});

describe('governance-sensitive changes are audited, not refused, for trusted PRs (DEC-0072; merge and arm)', () => {
  it.each([
    '.ai-sdlc/agent-role.yaml',
    '.ai-sdlc/trusted-reviewers.yaml',
    '.ai-sdlc/templates/x.md',
    '.ai-sdlc/autonomy.yaml',
    '.ai-sdlc/pipeline.yaml',
    '.ai-sdlc/transcript-leaves.jsonl.bak',
    '.ai-sdlc/attestations/sub/x.json',
    '.ai-sdlc/attestations',
    '.ai-sdlc/attestations/../agent-role.yaml',
    '.ai-sdlc/reviews/x/../../agent-role.yaml',
    '.ai-sdlc/./agent-role.yaml',
    '.ai-sdlc/foo/../attestations/../trusted-reviewers.yaml',
    '.ai-sdlc',
    'ai-sdlc-plugin/hooks/enforce-blocked-actions.js',
    'ai-sdlc-plugin/hooks/lib/governance-resolver.js',
    'ai-sdlc-plugin/.claude-plugin/plugin.json',
    'ai-sdlc-plugin/agents/developer.md',
    'ai-sdlc-plugin/commands/execute.md',
    'ai-sdlc-plugin/scripts/sign-attestation.mjs',
    'pipeline-cli/src/governance/merge-if-eligible.ts',
    'pipeline-cli/src/cli/merge-if-eligible.ts',
    'pipeline-cli/src/cli/merge-if-eligible.test.ts',
    'pipeline-cli/bin/cli-merge-if-eligible.mjs',
    'pipeline-cli/src/runtime/exec.ts',
    'pipeline-cli/package.json',
    'pipeline-cli/tsconfig.json',
    'pipeline-cli/tsconfig.build.json',
    '.github/workflows/ci.yml',
    '.github/CODEOWNERS',
    '.github',
    '.husky/pre-push',
    '.husky',
    'scripts/check-coverage.sh',
    'scripts/check-attestation-sign.test.mjs',
    '.claude/settings.json',
    '.claude',
    '.opencode',
    '.opencode/plugins/x.js',
    '.codex',
    '.codex/config.toml',
    'AGENTS.md',
    'docs/AGENTS.md',
    'CODEOWNERS',
    'docs/CODEOWNERS',
    'spec/schemas/agent-role.schema.json',
    'opencode.json',
    'opencode.jsonc',
    'CLAUDE.md',
    'packages/app/CLAUDE.md',
    '.AI-SDLC/agent-role.yaml',
    'AI-SDLC-Plugin/Hooks/x.js',
    'claude.MD',
    './.ai-sdlc/x',
    '/.github/workflows/x.yml',
    '.github//workflows/x.yml',
    '.ai-sdlc\\agent-role.yaml',
    'docs/../.github/workflows/x.yml',
  ])('path %s is sensitive', (path) => {
    expect(isGovernanceSensitivePath(path)).toBe(true);
  });

  it.each([
    '.ai-sdlc/reviews/aisdlc-9.jsonl',
    '.ai-sdlc/verdicts/aisdlc-9.json',
    '.ai-sdlc/transcripts/x.jsonl',
    '.ai-sdlc\\reviews\\x.jsonl',
    '.ai-sdlc/foo/../reviews/x.jsonl',
  ])('generated evidence %s is exempt', (path) => {
    expect(isGovernanceSensitivePath(path)).toBe(false);
  });

  it.each([
    'pipeline-cli/src/foo.ts',
    'pipeline-cli/src/foo.test.ts',
    'pipeline-cli/src/cli/other.ts',
    'pipeline-cli/src/runtime/other.ts',
    'pipeline-cli/README.md',
    'orchestrator/src/execute.ts',
    'orchestrator/package.json',
    'reference/src/core/validation.ts',
    'dogfood/src/runner/index.ts',
    'docs/api-reference/governance.md',
    'backlog/completed/aisdlc-9 - x.md',
    'backlog/tasks/aisdlc-9 - x.md',
    'spec/rfcs/RFC-0048-x.md',
    'spec/schemas/other.schema.json',
    'scripts/verify-attestation.mjs',
    'scripts/checkout-helper.sh',
    'scripts/sub/check-x.sh',
    'sub/.github/x.yml',
    'ai-sdlc-plugin/skills/x/SKILL.md',
    'ai-sdlc-plugin/mcp-server/src/x.ts',
    'pipeline-cli/src/governance-notes.md',
    'my-opencode.json.bak',
    'package.json',
    'README.md',
  ])('ordinary path %s is not sensitive', (path) => {
    expect(isGovernanceSensitivePath(path)).toBe(false);
  });

  it('checks both the new and the previous name (rename into and out of sensitive paths)', () => {
    expect(
      governanceSensitiveChanges([
        { path: '.ai-sdlc/x.yaml', previousPath: 'docs/x.yaml', status: 'renamed' },
      ]),
    ).toEqual(['.ai-sdlc/x.yaml']);
    expect(
      governanceSensitiveChanges([
        { path: 'docs/x.yaml', previousPath: '.ai-sdlc/x.yaml', status: 'renamed' },
      ]),
    ).toEqual(['.ai-sdlc/x.yaml']);
    expect(governanceSensitiveChanges([{ path: 'docs/a.md', status: 'added' }])).toEqual([]);
    expect(
      governanceSensitiveChanges([
        { path: 'CLAUDE.md', status: 'modified' },
        { path: 'CLAUDE.md', status: 'modified' },
      ]),
    ).toEqual(['CLAUDE.md']);
  });

  async function gate(
    files: Record<string, Partial<ExecResult>>,
    mode: 'merge' | 'arm',
    extra: {
      auditWriter?: BacklogAuditWriter;
      prViewOverrides?: Record<string, unknown>;
      extraHandlers?: Record<string, Partial<ExecResult>>;
    } = {},
  ) {
    const fake = makeFakeRunner({
      ...extra.extraHandlers,
      'gh pr view 42': { stdout: prView(extra.prViewOverrides) },
      ...MAIN_REF,
      ...files,
      'gh pr checks 42 --required': { stdout: JSON.stringify([{ name: 'ci', state: 'SUCCESS' }]) },
      ...COMMIT_OPERATOR,
      ...shaChecks(HEAD_A, [['ci', 'completed', 'success']]),
      'gh pr merge 42': {},
    });
    const r = await runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner: fake.runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
      mode,
      auditWriter: extra.auditWriter,
    });
    return { r, calls: fake.calls };
  }

  const TASK: Changed = ['backlog/completed/aisdlc-9 - do the thing.md'];

  for (const mode of ['merge', 'arm'] as const) {
    it(`${mode}: a trusted PR touching a governance path is eligible; paths are in the reason and audit`, async () => {
      const records: BacklogMergeAuditRecord[] = [];
      const { r, calls } = await gate(
        changedFiles([TASK, ['.ai-sdlc/agent-role.yaml', 'modified']]),
        mode,
        { auditWriter: (rec) => records.push(rec) },
      );
      expect(r.eligibility.eligible).toBe(true);
      expect(r.eligibility.reason).toMatch(
        /governance-sensitive paths changed.*\.ai-sdlc\/agent-role\.yaml/,
      );
      expect(r.governanceSensitivePaths).toEqual(['.ai-sdlc/agent-role.yaml']);
      expect(mode === 'merge' ? r.merged : r.armed).toBe(true);
      expect(calls.some((c) => c.args.includes('merge'))).toBe(true);
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({
        event: 'governance-path-merge',
        mode,
        prNumber: 42,
        governanceSensitivePaths: ['.ai-sdlc/agent-role.yaml'],
        outcome: mode === 'merge' ? 'merged' : 'armed',
      });
    });

    it(`${mode}: an untrusted (fork) PR on a governance path is still refused by trust evaluation`, async () => {
      const records: BacklogMergeAuditRecord[] = [];
      const { r, calls } = await gate(
        changedFiles([TASK, ['.ai-sdlc/agent-role.yaml', 'modified']]),
        mode,
        { auditWriter: (rec) => records.push(rec), prViewOverrides: { isCrossRepository: true } },
      );
      expect(r.eligibility.eligible).toBe(false);
      expect(r.eligibility.reason).toMatch(/fork/);
      expect(calls.some((c) => c.args.includes('merge'))).toBe(false);
      expect(records).toHaveLength(0);
    });

    it(`${mode}: a realistic attested code PR passes the path check`, async () => {
      const { r } = await gate(
        changedFiles([
          TASK,
          ['pipeline-cli/src/steps/04-flip-status.ts', 'modified'],
          ['pipeline-cli/src/steps/04-flip-status.test.ts', 'modified'],
          ['docs/operations/x.md', 'modified'],
          ['.ai-sdlc/reviews/aisdlc-9.jsonl'],
        ]),
        mode,
      );
      expect(r.eligibility.eligible).toBe(true);
    });

    it(`${mode}: the same PR that also edits the policy file lists only the sensitive paths`, async () => {
      const { r } = await gate(
        changedFiles([
          TASK,
          ['.ai-sdlc/reviews/x.jsonl'],
          ['.ai-sdlc/agent-role.yaml', 'modified'],
        ]),
        mode,
      );
      expect(r.eligibility.eligible).toBe(true);
      expect(r.eligibility.reason).toMatch(/\.ai-sdlc\/agent-role\.yaml/);
      expect(r.eligibility.reason).not.toMatch(/reviews/);
    });

    it(`${mode}: an ordinary code, docs, backlog, spec and reference PR passes`, async () => {
      const { r } = await gate(
        changedFiles([
          TASK,
          ['orchestrator/src/execute.ts', 'modified'],
          ['reference/src/core/validation.ts', 'modified'],
          ['spec/rfcs/RFC-0048-x.md', 'modified'],
          ['spec/schemas/other.schema.json', 'modified'],
          ['docs/api-reference/x.md', 'modified'],
          ['backlog/tasks/aisdlc-9 - x.md', 'renamed', 'backlog/completed/aisdlc-9 - x.md'],
        ]),
        mode,
        {
          // AISDLC-1449: the RFC's base copy is read; it declares no review authorities.
          extraHandlers: {
            'contents/spec/rfcs/RFC-0048-x.md': { stdout: '---\nid: RFC-0048\n---\n' },
          },
        },
      );
      expect(r.eligibility.eligible).toBe(true);
    });

    it(`${mode}: reports a rename out of a governance path`, async () => {
      const { r } = await gate(
        changedFiles([['docs/moved.yaml', 'renamed', '.ai-sdlc/old.yaml']]),
        mode,
      );
      expect(r.eligibility.reason).toMatch(/\.ai-sdlc\/old\.yaml/);
    });

    it(`${mode}: the file list is the compare between main's SHA and the PINNED head`, async () => {
      // A (stale/other-head) PR files list would show a governance change; it must never be consulted.
      const { r, calls } = await gate(
        {
          ...changedFiles([TASK]),
          'pulls/42/files': { stdout: JSON.stringify({ filename: '.ai-sdlc/agent-role.yaml' }) },
        },
        mode,
      );
      expect(r.eligibility.eligible).toBe(true);
      const urls = calls.filter((c) => c.args[0] === 'api').map((c) => String(c.args[1]));
      expect(urls).toContain(`repos/org/repo/compare/${MAIN_SHA}...${HEAD_A}?per_page=100`);
      expect(urls.some((u) => u.includes('/pulls/'))).toBe(false);
    });

    it(`${mode}: refuses when the compare cannot be read, is malformed, or has no files`, async () => {
      const failed = await gate({ 'compare/': { code: 1, stderr: 'HTTP 500' } }, mode);
      expect(failed.r.eligibility.reason).toMatch(/could not list every file/);
      const garbage = await gate({ 'compare/': { stdout: 'not json' } }, mode);
      expect(garbage.r.eligibility.reason).toMatch(/could not list every file/);
      const noName = await gate({ 'compare/': { stdout: '{"status":"added"}' } }, mode);
      expect(noName.r.eligibility.reason).toMatch(/could not list every file/);
      const none = await gate({ 'compare/': { stdout: '' } }, mode);
      expect(none.r.eligibility.reason).toMatch(/no changed files relative to main/);
      expect(none.r.merged).toBe(false);
      expect(none.r.armed).toBeFalsy();
    });

    it(`${mode}: refuses at GitHub's 300-file compare cap, passes just under it, dedupes repeated pages`, async () => {
      const files = (n: number): Changed[] =>
        Array.from({ length: n }, (_, i): Changed => [`docs/f${i}.md`]);
      const capped = await gate(changedFiles([TASK, ...files(299)]), mode);
      expect(capped.r.eligibility.reason).toMatch(
        /could not list every file.*could not fetch head/,
      );
      const under = await gate(changedFiles([TASK, ...files(298)]), mode);
      expect(under.r.eligibility.eligible).toBe(true);
      // The compare endpoint repeats the file list on every commit page.
      const page = changedFiles([TASK, ...files(200)])['compare/'].stdout ?? '';
      const repeated = await gate({ 'compare/': { stdout: `${page}\n${page}\n${page}` } }, mode);
      expect(repeated.r.eligibility.eligible).toBe(true);
    });
  }

  describe('more than 300 changed files (AISDLC-1505)', () => {
    const many = (n: number, extra: Changed[] = []): Changed[] => [
      TASK,
      ...Array.from({ length: n - 1 }, (_, i): Changed => [`docs/f${i}.md`]),
      ...extra,
    ];
    const local = (files: Changed[]) =>
      vi.mocked(localDiffChangedFiles).mockReturnValueOnce({
        files: files.map(([path, status, previousPath]) => ({
          path,
          status: status ?? 'added',
          ...(previousPath ? { previousPath } : {}),
        })),
      });

    it('a 317-file PR of allowed files takes its list from the local diff and passes', async () => {
      local(many(317));
      const { r } = await gate(changedFiles(many(300)), 'merge');
      expect(r.eligibility.reason ?? '').not.toMatch(/could not list/);
      expect(localDiffChangedFiles).toHaveBeenCalledWith(MAIN_SHA, HEAD_A, undefined);
    });
  });

  it('resolves main once and reuses it for the compare base', async () => {
    const fake = makeFakeRunner({
      'gh pr view 42': { stdout: prView() },
      ...MAIN_REF,
      ...changedFiles([['backlog/completed/aisdlc-9 - do the thing.md']]),
      ...COMMIT_OPERATOR,
    });
    let calls = 0;
    const runner: Runner = async (c, a, o) => {
      if (a.join(' ').includes('git/ref/heads/main')) {
        calls += 1;
        return calls === 1
          ? { stdout: MAIN_REF['git/ref/heads/main'].stdout ?? '', stderr: '', code: 0 }
          : { stdout: '', stderr: 'x', code: 1 };
      }
      return fake.runner(c, a, o);
    };
    // Memoised: a single resolution serves every read, so a later failure cannot matter.
    const r = await runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
      mode: 'arm',
      dryRun: true,
    });
    expect(r.eligibility.eligible).toBe(true);
    expect(calls).toBe(1);
  });
});

describe('resolveRepoSlug rejects dot owners and repos', () => {
  it('refuses ".", ".." in either position', async () => {
    for (const slug of ['./repo', '../repo', 'org/.', 'org/..', '../..']) {
      const { runner } = makeFakeRunner({ 'gh repo view': { stdout: `${slug}\n` } });
      expect(await resolveRepoSlug(runner)).toBeNull();
    }
    const ok = makeFakeRunner({ 'gh repo view': { stdout: 'org/.github\n' } });
    expect(await resolveRepoSlug(ok.runner)).toBe('org/.github');
  });
});

describe('defaultBacklogAuditWriter (DEC-0072)', () => {
  it('appends a JSONL line under _governance and never throws on write failure', () => {
    const dir = mkdtempSync(join(tmpdir(), 'audit-'));
    try {
      const rec: BacklogMergeAuditRecord = {
        ts: '2026-10-10T00:00:00.000Z',
        event: 'governance-path-merge',
        sourceKind: 'backlog',
        prNumber: 1,
        repo: 'o/r',
        mode: 'merge',
        headSha: HEAD_A,
        governanceSensitivePaths: ['.github/x.yml'],
        outcome: 'merged',
        reason: 'x',
      };
      defaultBacklogAuditWriter(dir)(rec);
      const out = execFileSync('cat', [join(dir, '_governance', 'merge-audit-2026-10-10.jsonl')], {
        encoding: 'utf8',
      });
      expect(JSON.parse(out.trim()).governanceSensitivePaths).toEqual(['.github/x.yml']);
      writeFileSync(join(dir, 'blocker'), 'x');
      expect(() => defaultBacklogAuditWriter(join(dir, 'blocker'))(rec)).not.toThrow();
    } finally {
      removeFixtureDir(dir);
    }
  });
});

describe('runMergeIfEligible - decisions-sync source kind (AISDLC-895)', () => {
  const EVENT = '.ai-sdlc/_decisions/events/2026-10-15T16-05-08.310Z__DEC-0233__x__abc.json';
  const base = (files: ReturnType<typeof changedFiles>, pr: Record<string, unknown> = {}) => ({
    'gh pr view 42': {
      stdout: prView({ headRefName: 'ai-sdlc/decisions-sync', files: [], ...pr }),
    },
    ...MAIN_REF,
    ...files,
    'gh pr checks 42 --required': { stdout: JSON.stringify([{ name: 'ci', state: 'SUCCESS' }]) },
    ...COMMIT_OPERATOR,
    ...shaChecks(HEAD_A, [['ci', 'completed', 'success']]),
    'gh pr merge 42': {},
  });
  const run = (handlers: Record<string, Partial<ExecResult> | Error>) => {
    const fake = makeFakeRunner(handlers);
    const promise = runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'decisions-sync',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner: fake.runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
    });
    return { promise, calls: fake.calls };
  };
  const merged = (calls: RecordedCall[]) => calls.some((c) => c.args.includes('merge'));

  it('trusts the kind and merges a green CLEAN events-only PR on the sync branch', async () => {
    expect(isTrustedSourceKind('decisions-sync')).toBe(true);
    const { promise, calls } = run(base(changedFiles([[EVENT]])));
    const r = await promise;
    expect(r.merged).toBe(true);
    expect(merged(calls)).toBe(true);
  });

  it('refuses a path outside the events directory, naming the path', async () => {
    const { promise, calls } = run(
      base(changedFiles([[EVENT], ['pipeline-cli/src/evil.ts', 'modified']])),
    );
    const r = await promise;
    expect(r.merged).toBe(false);
    expect(r.eligibility.reason).toMatch(/pipeline-cli\/src\/evil\.ts/);
    expect(merged(calls)).toBe(false);
  });

  it('refuses the legacy ledger path and traversal', () => {
    expect(
      decisionsSyncPathRefusal([{ path: '.ai-sdlc/_decisions/events.jsonl', status: 'modified' }]),
    ).toMatch(/events\.jsonl/);
    expect(
      decisionsSyncPathRefusal([{ path: '.ai-sdlc/_decisions/events/../x', status: 'added' }]),
    ).toMatch(/\.\.\/x/);
    expect(decisionsSyncPathRefusal([{ path: EVENT, status: 'added' }])).toBeNull();
  });

  it('refuses any other head branch, naming it', async () => {
    const { promise, calls } = run(
      base(changedFiles([[EVENT]]), { headRefName: 'ai-sdlc/aisdlc-9-do-thing' }),
    );
    const r = await promise;
    expect(r.merged).toBe(false);
    expect(r.eligibility.reason).toMatch(/ai-sdlc\/aisdlc-9-do-thing/);
    expect(merged(calls)).toBe(false);
  });

  it('keeps the fork, base and author checks', async () => {
    for (const [pr, re] of [
      [{ isCrossRepository: true }, /fork/],
      [{ baseRefName: 'dev' }, /base branch/],
      [{ author: { login: 'mallory' } }, /mallory/],
    ] as const) {
      const r = await run(base(changedFiles([[EVENT]]), pr)).promise;
      expect(r.merged).toBe(false);
      expect(r.eligibility.reason).toMatch(re);
    }
  });
});

describe('runMergeIfEligible - envelope lane (AISDLC-1548)', () => {
  const ENV = '.ai-sdlc/attestations/mcp-server-0.51.0.dsse.json';
  const run = (files: ReturnType<typeof changedFiles>) => {
    const fake = makeFakeRunner({
      'gh pr view 42': {
        stdout: prView({
          headRefName: 'ai-sdlc/mcp-envelope-0.51.0',
          files: [{ path: ENV, changeType: 'ADDED' }],
        }),
      },
      ...MAIN_REF,
      ...files,
      'commits/': { stdout: '{"author":null,"committer":null}' },
      'gh pr merge 42': {},
    });
    return runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'envelope',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner: fake.runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
      mode: 'arm',
    });
  };

  it('arms an envelope PR whose head author has no GitHub login', async () => {
    expect((await run(changedFiles([[ENV]]))).armed).toBe(true);
  });

  it('refuses when the compare diff has a second file or a rename', async () => {
    const r = await run(changedFiles([[ENV], ['README.md', 'modified']]));
    expect(r.armed).toBeFalsy();
    expect(r.eligibility.reason).toMatch(/exactly one file/);
    const renamed = await run(
      changedFiles([[ENV, 'renamed', '.ai-sdlc/attestations/mcp-server-0.50.0.dsse.json']]),
    );
    expect(renamed.armed).toBeFalsy();
  });
});

describe('deps follow-up listing failures (AISDLC-1548)', () => {
  async function listing(commitsRes: Partial<ExecResult>) {
    const { runner } = makeFakeRunner({
      'pulls/7/commits': commitsRes,
      'commits/': { stdout: '{"author":"deefactorial","committer":"deefactorial"}' },
    });
    return evaluatePrTrust({
      snapshot: {
        ...SNAPSHOT,
        authorLogin: 'dependabot[bot]',
        headRefName: 'dependabot/go_modules/x',
      },
      mergeAuthors: ['deefactorial'],
      repoSlug: 'org/repo',
      taskPrefix: 'AISDLC',
      sourceKind: 'deps',
      prNumber: 7,
      mainSha: async () => MAIN_SHA,
      runner,
    });
  }

  it('fails closed on a failed or malformed commit listing', async () => {
    expect(await listing({ code: 1 })).toMatch(/could not list the PR commits/);
    expect(await listing({ stdout: 'not json' })).toMatch(/could not read the PR commits/);
  });

  it('refuses an unlinked follow-up author', async () => {
    const sha = 'c'.repeat(40);
    const r = await listing({
      stdout: `{"sha":"${'d'.repeat(40)}","author":"dependabot[bot]"}\n{"sha":"${sha}","author":null}`,
    });
    expect(r).toMatch(/not linked to a GitHub account/);
  });
});

describe('decision evidence ledger paths (AISDLC-1476)', () => {
  it('both lists accept one DEC-NNNN.json ledger file', () => {
    for (const re of [DOCS_ONLY_PATTERN, RECORDS_ONLY_PATTERN]) {
      expect(re.test('.ai-sdlc/decisions/evidence/DEC-0056.json')).toBe(true);
      expect(re.test('.ai-sdlc/decisions/evidence/DEC-12345.json')).toBe(true);
    }
  });

  it('both lists reject nested, non-json, malformed and sibling paths', () => {
    for (const re of [DOCS_ONLY_PATTERN, RECORDS_ONLY_PATTERN]) {
      for (const p of [
        '.ai-sdlc/decisions/evidence/x/y.json',
        '.ai-sdlc/decisions/evidence/DEC-1.js',
        '.ai-sdlc/decisions/evidence/DEC-0056.js',
        '.ai-sdlc/decisions/evidence/DEC-0056.json.sh',
        '.ai-sdlc/decisions/other.json',
      ]) {
        expect(re.test(p), `${p} must not match`).toBe(false);
      }
    }
  });
});

describe('runMergeIfEligible - docs lane (AISDLC-878)', () => {
  const DOC = 'backlog/tasks/aisdlc-900 - thing.md';
  const base = (files: ReturnType<typeof changedFiles>, pr: Record<string, unknown> = {}) => ({
    'gh pr view 42': {
      stdout: prView({ headRefName: 'ai-sdlc/file-aisdlc-900', files: [], ...pr }),
    },
    ...MAIN_REF,
    ...files,
    ...COMMIT_OPERATOR,
    'gh pr merge 42': {},
  });
  const run = (handlers: Record<string, Partial<ExecResult> | Error>) => {
    const fake = makeFakeRunner(handlers);
    const promise = runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'docs',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner: fake.runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
      mode: 'arm',
    });
    return { promise, calls: fake.calls };
  };
  const armed = (calls: RecordedCall[]) => calls.some((c) => c.args.includes('merge'));

  it('arms a docs-only ai-sdlc/file-* PR', async () => {
    expect(isTrustedSourceKind('docs')).toBe(true);
    const { promise, calls } = run(
      base(changedFiles([[DOC], ['docs/operations/a.md'], ['spec/rfcs/RFC-0001.md']])),
    );
    const r = await promise;
    expect(r.armed).toBe(true);
    expect(armed(calls)).toBe(true);
  });

  it('refuses briefs, agent memory and root instruction files (AISDLC-971)', async () => {
    for (const p of ['.ai-sdlc/dispatch/briefs/a.md', '.claude/memory/m.md', 'CLAUDE.md']) {
      const { promise, calls } = run(base(changedFiles([[DOC], [p]])));
      const r = await promise;
      expect(r.armed).toBeFalsy();
      expect(armed(calls)).toBe(false);
    }
  });

  it('refuses a PR touching a non-docs path, naming it', async () => {
    const { promise, calls } = run(
      base(changedFiles([[DOC], ['pipeline-cli/src/evil.ts', 'modified']])),
    );
    const r = await promise;
    expect(r.armed).toBeFalsy();
    expect(r.eligibility.reason).toMatch(/pipeline-cli\/src\/evil\.ts/);
    expect(armed(calls)).toBe(false);
  });

  it('refuses a head branch outside ai-sdlc/file-*', async () => {
    const r = await run(base(changedFiles([[DOC]]), { headRefName: 'ai-sdlc/aisdlc-9-x' })).promise;
    expect(r.armed).toBeFalsy();
    expect(r.eligibility.reason).toMatch(/ai-sdlc\/aisdlc-9-x/);
  });

  it('accepts docs/* and ai-sdlc/file-* heads, refuses others naming both prefixes (AISDLC-1006)', async () => {
    for (const head of ['docs/rfc-0056-oq-walkthrough', 'ai-sdlc/file-aisdlc-975']) {
      const r = await run(base(changedFiles([[DOC]]), { headRefName: head })).promise;
      expect(r.armed).toBe(true);
    }
    for (const head of ['feat/x', 'ai-sdlc/aisdlc-1-x']) {
      const r = await run(base(changedFiles([[DOC]]), { headRefName: head })).promise;
      expect(r.armed).toBeFalsy();
      expect(r.eligibility.reason).toMatch(
        /"ai-sdlc\/file-\*" or "ai-sdlc\/update-\*" or "ai-sdlc\/close-\*" or "docs\/\*"/,
      );
    }
  });

  it('arms an ai-sdlc/file-dec-* PR carrying decision events and the evidence ledger (AISDLC-1476)', async () => {
    const { promise, calls } = run(
      base(
        changedFiles([
          [
            '.ai-sdlc/_decisions/events/2026-11-27T22-15-23.798Z__DEC-0457__decision-opened__3a.json',
          ],
          [
            '.ai-sdlc/_decisions/events/2026-11-27T22-47-06.077Z__DEC-0457__operator-answered__72.json',
          ],
          ['.ai-sdlc/decisions/evidence/DEC-0457.json'],
        ]),
        { headRefName: 'ai-sdlc/file-dec-0457-answer-2247' },
      ),
    );
    const r = await promise;
    expect(r.eligibility.reason ?? '').not.toMatch(/docs-only list/);
    expect(r.armed).toBe(true);
    expect(armed(calls)).toBe(true);
  });

  it('docsLanePathRefusal handles renames and traversal', () => {
    expect(docsLanePathRefusal([{ path: DOC, status: 'added' }])).toBeNull();
    expect(
      docsLanePathRefusal([{ path: DOC, previousPath: 'scripts/x.sh', status: 'renamed' }]),
    ).toMatch(/scripts\/x\.sh/);
    expect(docsLanePathRefusal([{ path: 'docs/../src/x.ts', status: 'added' }])).toMatch(/\.\./);
  });

  it('docsLanePathRefusal accepts an RFC plus the open-question count file (AISDLC-1580)', () => {
    const rfc = {
      path: 'spec/rfcs/RFC-0065-native-tracker-issue-execution.md',
      status: 'modified' as const,
    };
    const counts = { path: 'spec/rfcs/open-question-counts.json', status: 'modified' as const };
    expect(docsLanePathRefusal([rfc, counts])).toBeNull();
    const test = {
      path: 'pipeline-cli/src/dor/upstream-oq-gate.test.ts',
      status: 'modified' as const,
    };
    expect(docsLanePathRefusal([rfc, counts, test])).toMatch(/upstream-oq-gate\.test\.ts/);
  });
});

describe('runMergeIfEligible — arm reports what GitHub shows (AISDLC-1009)', () => {
  const SHA = 'c'.repeat(40);
  const readback = (v: Record<string, unknown>) => ({
    'gh pr view 42 --json autoMergeRequest': { stdout: JSON.stringify(v) },
  });
  const base = (allow: string, extra: Record<string, Partial<ExecResult>> = {}) =>
    Object.fromEntries([
      ...Object.entries(extra),
      ...Object.entries(defaults(allow)).filter(([k]) => !(k in extra)),
    ]);
  const defaults = (allow: string): Record<string, Partial<ExecResult>> => ({
    ...readback({ autoMergeRequest: null, state: 'MERGED', mergeCommit: { oid: SHA } }),
    'gh api repos/org/repo --jq': { stdout: `${allow}\n` },
    'gh pr view 42': { stdout: prView() },
    ...MAIN_REF,
    ...CLEAN_FILES,
    'gh pr checks 42 --required': { stdout: JSON.stringify([{ name: 'ci', state: 'SUCCESS' }]) },
    ...COMMIT_OPERATOR,
    ...shaChecks(HEAD_A, [['ci', 'completed', 'success']]),
    'gh pr merge 42': {},
  });
  const armedView = readback({ autoMergeRequest: { enabledAt: 'x' }, state: 'OPEN' });
  const blocked = { 'gh pr view 42': { stdout: prView({ mergeStateStatus: 'BLOCKED' }) } };
  function run(handlers: Record<string, Partial<ExecResult> | Error>, audits?: unknown[]) {
    const fake = makeFakeRunner(handlers);
    const promise = runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner: fake.runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
      mode: 'arm',
      auditWriter: audits ? (r) => audits.push(r) : undefined,
    });
    return { promise, calls: fake.calls };
  }
  const autoCalls = (calls: RecordedCall[]) => calls.filter((c) => c.args.includes('--auto'));

  it('allow_auto_merge=false + eligible PR: lands directly, reports landed with the sha, never arms', async () => {
    const { promise, calls } = run(base('false'));
    const r = await promise;
    expect(r).toMatchObject({
      merged: true,
      outcome: 'landed',
      mergeSha: SHA,
      allowAutoMerge: false,
    });
    expect(r.armed).toBeFalsy();
    expect(r.eligibility.reason).toContain(SHA);
    expect(autoCalls(calls)).toEqual([]);
    expect(calls.some((c) => c.args.includes('merge') && c.args.includes('42'))).toBe(true);
  });

  it('allow_auto_merge=false + PR not yet eligible: not-armable naming the reason, nothing merged or armed', async () => {
    const { promise, calls } = run(base('false', blocked));
    const r = await promise;
    expect(r).toMatchObject({ merged: false, outcome: 'not-armable', allowAutoMerge: false });
    expect(r.eligibility.eligible).toBe(false);
    expect(r.eligibility.reason).toMatch(/^not-armable: auto-merge unavailable on this repository/);
    expect(r.eligibility.reason).toContain('BLOCKED');
    expect(calls.some((c) => c.args.includes('merge'))).toBe(false);
  });

  it('allow_auto_merge=true: ARMED only after the read-back shows an autoMergeRequest', async () => {
    const armed = await run(base('true', armedView)).promise;
    expect(armed).toMatchObject({ armed: true, outcome: 'armed', allowAutoMerge: true });
  });

  it('allow_auto_merge=true: a read-back without autoMergeRequest reports the observed state, not ARMED', async () => {
    const open = await run(base('true', readback({ autoMergeRequest: null, state: 'OPEN' })))
      .promise;
    expect(open.armed).toBeFalsy();
    expect(open.outcome).toBe('refused');
    expect(open.eligibility.reason).toMatch(/state=OPEN, no autoMergeRequest/);
    const landed = await run(base('true')).promise;
    expect(landed).toMatchObject({ merged: true, outcome: 'landed', mergeSha: SHA });
    expect(landed.armed).toBeFalsy();
    const broken = await run(base('true', { 'gh pr view 42 --json autoMergeRequest': { code: 1 } }))
      .promise;
    expect(broken.eligibility.reason).toMatch(/could not read the PR back/);
  });

  it('an unreadable allow_auto_merge keeps the arm path (null recorded)', async () => {
    const r = await run(base('', { ...armedView, 'gh api repos/org/repo --jq': { code: 1 } }))
      .promise;
    expect(r).toMatchObject({ armed: true, allowAutoMerge: null });
    const odd = await run(base('maybe', armedView)).promise;
    expect(odd.allowAutoMerge).toBeNull();
  });

  it('the audit record carries the observed outcome and allow_auto_merge', async () => {
    const files = changedFiles([['.ai-sdlc/agent-role.yaml', 'modified']]);
    const audits: Array<Record<string, unknown>> = [];
    await run({ ...base('false'), ...files }, audits).promise;
    await run({ ...base('true', armedView), ...files }, audits).promise;
    await run({ ...base('false', blocked), ...files }, audits).promise;
    expect(audits.map((a) => [a['outcome'], a['allowAutoMerge']])).toEqual([
      ['landed', false],
      ['armed', true],
      ['not-armable', false],
    ]);
  });
});

describe('runMergeIfEligible — hold label (AISDLC-1386)', () => {
  const HOLD = [{ name: 'ai-sdlc/hold' }];
  const ALL_OK: Record<string, Partial<ExecResult>> = {
    'gh api repos/org/repo --jq': { stdout: 'true\n' },
    ...MAIN_REF,
    ...CLEAN_FILES,
    'gh pr checks 42 --required': { stdout: JSON.stringify([{ name: 'ci', state: 'SUCCESS' }]) },
    ...COMMIT_OPERATOR,
    ...shaChecks(HEAD_A, [['ci', 'completed', 'success']]),
    'gh pr merge 42': {},
  };
  const opts = (runner: Runner, extra: Partial<RunMergeIfEligibleOptions> = {}) => ({
    prNumber: 42,
    sourceKind: 'backlog' as const,
    repoSlug: 'org/repo',
    repoRoot: '/unused',
    runner,
    policyYaml: GREEN_YAML,
    taskPrefix: 'AISDLC',
    ...extra,
  });
  const mergeCalls = (calls: RecordedCall[]) => calls.filter((c) => c.args[1] === 'merge');

  it('reads the labels and the auto-merge request in the one PR view', async () => {
    const { runner, calls } = makeFakeRunner({
      'gh pr view 42': { stdout: prView({ labels: HOLD, autoMergeRequest: { enabledAt: 'x' } }) },
    });
    const snap = await fetchPrSnapshot(42, 'org/repo', runner);
    expect(snap).toMatchObject({ labels: ['ai-sdlc/hold'], autoMergeArmed: true });
    expect(calls[0].args.join(' ')).toMatch(/labels,autoMergeRequest/);
    const none = await fetchPrSnapshot(
      42,
      'org/repo',
      makeFakeRunner({ 'gh pr view 42': { stdout: prView({ labels: [{ x: 1 }] }) } }).runner,
    );
    expect(none).toMatchObject({ labels: [], autoMergeArmed: false });
  });

  it('refuses a held PR for merge and for --arm, calling no merge', async () => {
    for (const mode of ['merge', 'arm'] as const) {
      const fake = makeFakeRunner({
        ...ALL_OK,
        'gh pr view 42': { stdout: prView({ labels: HOLD }) },
      });
      const r = await runMergeIfEligible(opts(fake.runner, { mode }));
      expect(r.merged).toBe(false);
      expect(r.armed).toBeUndefined();
      expect(r.eligibility).toEqual({
        eligible: false,
        reason: 'PR is held (label ai-sdlc/hold)',
      });
      expect(mergeCalls(fake.calls)).toEqual([]);
    }
  });

  it('disarms an armed held PR (never in a dry run) and reports a failed disarm', async () => {
    const armed = { stdout: prView({ labels: HOLD, autoMergeRequest: { enabledAt: 'x' } }) };
    const fake = makeFakeRunner({ ...ALL_OK, 'gh pr view 42': armed });
    const r = await runMergeIfEligible(opts(fake.runner, { mode: 'arm' }));
    expect(r.disarmed).toBe(true);
    expect(r.merged).toBe(false);
    expect(r.eligibility.reason).toMatch(/held .*auto-merge was disarmed/);
    expect(mergeCalls(fake.calls).map((c) => c.args)).toEqual([
      ['pr', 'merge', '42', '--disable-auto', '--repo', 'org/repo'],
    ]);

    const dry = makeFakeRunner({ ...ALL_OK, 'gh pr view 42': armed });
    const d = await runMergeIfEligible(opts(dry.runner, { dryRun: true }));
    expect(d.eligibility.reason).toBe('PR is held (label ai-sdlc/hold)');
    expect(mergeCalls(dry.calls)).toEqual([]);

    const failing = makeFakeRunner({
      ...ALL_OK,
      'gh pr view 42': armed,
      'gh pr merge 42': { code: 1, stderr: 'nope' },
    });
    const f = await runMergeIfEligible(opts(failing.runner));
    expect(f.disarmed).toBeUndefined();
    expect(f.eligibility.reason).toMatch(/disarming auto-merge failed: nope/);
  });

  it('refuses when the label appears on the re-read before arming or merging', async () => {
    for (const mode of ['merge', 'arm'] as const) {
      let views = 0;
      const calls: RecordedCall[] = [];
      const delegate = makeFakeRunner(ALL_OK).runner;
      const runner: Runner = async (command, args, o) => {
        calls.push({ command, args });
        if (args[1] === 'view') {
          views += 1;
          return { stdout: prView(views === 1 ? {} : { labels: HOLD }), stderr: '', code: 0 };
        }
        return delegate(command, args, o);
      };
      const r = await runMergeIfEligible(opts(runner, { mode }));
      expect(r.eligibility.reason).toBe('PR is held (label ai-sdlc/hold)');
      expect(mergeCalls(calls)).toEqual([]);
    }
  });
});

describe('runMergeIfEligible — review-authority hold (AISDLC-1449, DEC-0440)', () => {
  const RFC = 'spec/rfcs/RFC-0018-in-soul-journey-pattern.md';
  const TASK = 'backlog/completed/aisdlc-9 - do the thing.md';
  const DECLARED =
    '---\nid: RFC-0018\nreviewAuthorities:\n  - role: design\n    login: mohirt\n  - role: product\n    login: akillies\n---\n# body\n';
  const UNDECLARED = '---\nid: RFC-0018\nstatus: Draft\n---\n# body\n';
  const contents = (path: string) => `contents/${path}?ref=${MAIN_SHA}`;
  const handlers = (
    files: ReturnType<typeof changedFiles>,
    base: Record<string, Partial<ExecResult>>,
    pr: Record<string, unknown> = {},
  ): Record<string, Partial<ExecResult>> => ({
    'gh api repos/org/repo --jq': { stdout: 'true\n' },
    'gh pr view 42': { stdout: prView(pr) },
    ...MAIN_REF,
    ...base,
    ...files,
    'gh pr checks 42 --required': { stdout: JSON.stringify([{ name: 'ci', state: 'SUCCESS' }]) },
    ...COMMIT_OPERATOR,
    ...shaChecks(HEAD_A, [['ci', 'completed', 'success']]),
    'gh pr merge 42': {},
  });
  const run = async (
    h: Record<string, Partial<ExecResult>>,
    extra: Partial<RunMergeIfEligibleOptions> = {},
  ) => {
    const fake = makeFakeRunner(h);
    const r = await runMergeIfEligible({
      prNumber: 42,
      sourceKind: 'backlog',
      repoSlug: 'org/repo',
      repoRoot: '/unused',
      runner: fake.runner,
      policyYaml: GREEN_YAML,
      taskPrefix: 'AISDLC',
      ...extra,
    });
    return { r, calls: fake.calls };
  };
  const merges = (calls: RecordedCall[]) => calls.filter((c) => c.args[1] === 'merge');

  it('refuses a change to a declared RFC for every mode, naming the RFC, roles and logins', async () => {
    for (const mode of ['merge', 'arm'] as const) {
      const { r, calls } = await run(
        handlers(changedFiles([[TASK], [RFC, 'modified']]), {
          [contents(RFC)]: { stdout: DECLARED },
        }),
        { mode },
      );
      expect(r.merged).toBe(false);
      expect(r.armed).toBeUndefined();
      expect(r.eligibility.reason).toMatch(/RFC-0018/);
      expect(r.eligibility.reason).toMatch(/design \(mohirt\), product \(akillies\)/);
      expect(r.eligibility.reason.endsWith('merge by hand after they reply (DEC-0440)')).toBe(true);
      expect(merges(calls)).toEqual([]);
      // The base copy is read at the main commit, never at the PR head.
      expect(calls.some((c) => c.args.join(' ').includes(contents(RFC)))).toBe(true);
      expect(calls.some((c) => c.args.join(' ').includes(`ref=${HEAD_A}`))).toBe(false);
    }
  });

  it('refuses the docs lane too', async () => {
    const { r } = await run(
      handlers(
        changedFiles([[RFC, 'modified']]),
        { [contents(RFC)]: { stdout: DECLARED } },
        { headRefName: 'docs/rfc-0018-v041' },
      ),
      { sourceKind: 'docs', mode: 'arm' },
    );
    expect(r.armed).toBeUndefined();
    expect(r.eligibility.reason).toMatch(/DEC-0440/);
  });

  it('still refuses when the PR removes the declaration, renames or deletes the RFC', async () => {
    // The PR head drops reviewAuthorities; the base copy still declares it.
    for (const files of [
      changedFiles([[TASK], [RFC, 'modified']]),
      changedFiles([[TASK], [RFC, 'removed']]),
      changedFiles([[TASK], ['spec/rfcs/RFC-0018-renamed.md', 'renamed', RFC]]),
    ]) {
      const { r, calls } = await run(handlers(files, { [contents(RFC)]: { stdout: DECLARED } }));
      expect(r.merged).toBe(false);
      expect(r.eligibility.reason).toMatch(/DEC-0440/);
      expect(merges(calls)).toEqual([]);
    }
  });

  it('merges a change to an undeclared RFC and a newly added RFC', async () => {
    const changed = await run(
      handlers(changedFiles([[TASK], [RFC, 'modified']]), {
        [contents(RFC)]: { stdout: UNDECLARED },
      }),
    );
    expect(changed.r.merged).toBe(true);
    const empty = await run(
      handlers(changedFiles([[TASK], [RFC, 'modified']]), {
        [contents(RFC)]: { stdout: '---\nid: RFC-0018\nreviewAuthorities: []\n---\n' },
      }),
    );
    expect(empty.r.merged).toBe(true);
    // A new file has no base copy: nothing is read and nothing is refused.
    const added = await run(handlers(changedFiles([[TASK], ['spec/rfcs/RFC-0999-new.md']]), {}));
    expect(added.r.merged).toBe(true);
    expect(added.calls.some((c) => c.args.join(' ').includes('contents/spec/rfcs'))).toBe(false);
  });

  it('refuses (fail closed) when the base copy cannot be read or parsed', async () => {
    const unreadable = await run(
      handlers(changedFiles([[TASK], [RFC, 'modified']]), {
        [contents(RFC)]: { code: 1, stderr: 'HTTP 502' },
      }),
    );
    expect(unreadable.r.merged).toBe(false);
    expect(unreadable.r.eligibility.reason).toMatch(/base copy could not be read/);
    expect(unreadable.r.eligibility.reason).toMatch(/DEC-0440\)$/);
    const broken = await run(
      handlers(changedFiles([[TASK], [RFC, 'modified']]), {
        [contents(RFC)]: { stdout: '---\nid: RFC-0018\nreviewAuthorities: [\n---\n' },
      }),
    );
    expect(broken.r.merged).toBe(false);
    expect(broken.r.eligibility.reason).toMatch(/could not be parsed/);
  });

  it('disarms an armed PR it holds (never in a dry run)', async () => {
    const h = handlers(
      changedFiles([[TASK], [RFC, 'modified']]),
      { [contents(RFC)]: { stdout: DECLARED } },
      { autoMergeRequest: { enabledAt: 'x' } },
    );
    const { r, calls } = await run(h, { mode: 'arm' });
    expect(r.disarmed).toBe(true);
    expect(r.eligibility.reason).toMatch(/^auto-merge was disarmed; .*DEC-0440\)$/);
    expect(merges(calls).map((c) => c.args)).toEqual([
      ['pr', 'merge', '42', '--disable-auto', '--repo', 'org/repo'],
    ]);
    const dry = await run(h, { dryRun: true });
    expect(dry.r.disarmed).toBeUndefined();
    expect(merges(dry.calls)).toEqual([]);
    const failing = await run({ ...h, 'gh pr merge 42': { code: 1, stderr: 'nope' } });
    expect(failing.r.disarmed).toBeUndefined();
    expect(failing.r.eligibility.reason).toMatch(/^disarming auto-merge failed \(nope\)/);
  });
});
