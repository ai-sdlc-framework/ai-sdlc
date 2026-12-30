import { describe, expect, it } from 'vitest';

import {
  classifyAndRecord,
  classifyPr,
  dropSupersededCancelled,
  PR_ACTIONS,
  type PrCheck,
  type PrFacts,
  type PrState,
} from './pr-state.js';

const ok = (name: string): PrCheck => ({ name, conclusion: 'success' });
const base: PrFacts = { prNumber: 7, taskId: 'AISDLC-1', headBranch: 'feat/x' };
const green = [ok('ai-sdlc/pr-ready'), ok('ai-sdlc/attestation')];

const rows: Array<[PrState, PrFacts]> = [
  ['merged', { ...base, merged: true }],
  ['armed-clean', { ...base, checks: green, mergeStateStatus: 'CLEAN', autoMergeArmed: true }],
  ['ready-to-flip', { ...base, checks: green, draft: true, approvedVerdict: true }],
  ['behind-or-dirty', { ...base, checks: green, mergeStateStatus: 'BEHIND' }],
  ['behind-or-dirty', { ...base, mergeStateStatus: 'DIRTY' }],
  [
    'needs-re-review',
    {
      ...base,
      checks: [
        { name: 'ai-sdlc/attestation', conclusion: 'failure', summary: 'content-hash mismatch' },
      ],
    },
  ],
  [
    'real-failure',
    {
      ...base,
      checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'FAIL foo.test.ts' }],
    },
  ],
  ['cancelled-or-infra', { ...base, checks: [{ name: 'build', conclusion: 'cancelled' }] }],
  ['cancelled-or-infra', { ...base, checks: [{ name: 'build', conclusion: 'infra' }] }],
  ['pending', { ...base, checks: [] }],
  ['pending', { ...base, checks: [{ name: 'build', conclusion: 'pending' }] }],
  [
    'pending',
    {
      ...base,
      checks: [
        { name: 'ai-sdlc/attestation', conclusion: 'success' },
        { name: 'ai-sdlc/pr-ready', conclusion: 'pending' },
      ],
    },
  ],
  ['manifest-branch-mismatch', { ...base, manifestBranch: 'feat/other' }],
  ['no-match', { ...base, checks: green, draft: true }],
  [
    'needs-re-review',
    {
      ...base,
      checks: [
        {
          name: 'ai-sdlc/attestation',
          conclusion: 'failure',
          summary: 'no-record no verdict ref for this head',
        },
      ],
    },
  ],
];

describe('classifyPr filing guard (AISDLC-1248)', () => {
  it('never returns manifest-branch-mismatch for a filing head', () => {
    const r = classifyPr({
      ...base,
      manifestBranch: 'ai-sdlc/aisdlc-521-slug',
      headBranch: 'ai-sdlc/update-aisdlc-521',
    });
    expect(r.state).not.toBe('manifest-branch-mismatch');
  });
});

describe('classifyPr (AISDLC-823)', () => {
  it.each(rows)('classifies %s', (state, facts) => {
    const c = classifyPr(facts);
    expect(c.state).toBe(state);
    expect(c.action).toBe(PR_ACTIONS[state]);
    expect(c.prNumber).toBe(7);
  });

  it('carries the failing line for a real failure', () => {
    expect(classifyPr(rows[6]![1]).failingLine).toBe('FAIL foo.test.ts');
  });

  it('keeps matching branches out of the mismatch row', () => {
    const c = classifyPr({ ...base, manifestBranch: 'feat/x' });
    expect(c.state).toBe('pending');
  });

  it('a non-attestation-hash attestation failure is not the re-sign row', () => {
    const c = classifyPr({
      ...base,
      checks: [{ name: 'ai-sdlc/attestation', conclusion: 'failure', summary: 'missing' }],
    });
    expect(c.state).toBe('no-match');
  });
});

describe('rate-limited (AISDLC-926)', () => {
  const rl = 'API rate limit exceeded for installation 123';
  const red = (name: string, summary?: string): PrCheck => ({
    name,
    conclusion: 'failure',
    ...(summary ? { summary } : {}),
  });

  it('classifies known checks failing with the installation reason', () => {
    const c = classifyPr({
      ...base,
      checks: [red('Detect Changes', rl), red('ai-sdlc/issue-link'), red('ai-sdlc/pr-ready', rl)],
    });
    expect(c.state).toBe('rate-limited');
    expect(c.action).toBe('wait-and-rerun');
  });

  it('a failed check outside the known set keeps the old classification', () => {
    const c = classifyPr({
      ...base,
      checks: [red('ai-sdlc/pr-ready', rl), red('Build & Test', 'boom')],
    });
    expect(c.state).toBe('real-failure');
  });

  it('a known failed check without the reason is still a real failure', () => {
    expect(classifyPr({ ...base, checks: [red('ai-sdlc/pr-ready', 'tests failed')] }).state).toBe(
      'real-failure',
    );
  });
});

describe('rate-limit signature (AISDLC-949)', () => {
  const rl = '##[error]API rate limit exceeded for installation';
  const job = (name: string, durationSec: number, summary?: string): PrCheck => ({
    name,
    conclusion: 'failure',
    durationSec,
    ...(summary ? { summary } : {}),
  });
  const rollup: PrCheck = { name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'rolled up' };

  it('PR 1652 shape: Detect Changes alone, 6 s', () => {
    expect(classifyPr({ ...base, checks: [job('Detect Changes', 6, rl), rollup] }).state).toBe(
      'rate-limited',
    );
  });

  it('PR 1687 shape: Detect Changes plus issue-link', () => {
    const c = classifyPr({
      ...base,
      checks: [job('Detect Changes', 8, rl), job('ai-sdlc/issue-link', 3, rl), rollup],
    });
    expect(c.state).toBe('rate-limited');
  });

  it('a genuine test failure stays real-failure', () => {
    const c = classifyPr({
      ...base,
      checks: [job('Detect Changes', 6, rl), job('Build & Test', 300, 'FAIL a.test.ts'), rollup],
    });
    expect(c.state).toBe('real-failure');
  });

  it('a slow job with the text stays real-failure', () => {
    expect(classifyPr({ ...base, checks: [job('Other job', 90, rl), rollup] }).state).toBe(
      'real-failure',
    );
  });
});

describe('classifyAndRecord event shape (AC-4)', () => {
  it('writes one DispatchPrClassified event per PR', () => {
    const events: Array<Record<string, unknown>> = [];
    const out = classifyAndRecord([base, { ...base, prNumber: 8, merged: true }], {
      write: (e) => {
        events.push(e);
        return true;
      },
    });
    expect(out).toHaveLength(2);
    expect(events).toEqual([
      {
        ts: '',
        type: 'DispatchPrClassified',
        taskId: 'AISDLC-1',
        prNumber: 7,
        state: 'pending',
        action: 'none',
      },
      {
        ts: '',
        type: 'DispatchPrClassified',
        taskId: 'AISDLC-1',
        prNumber: 8,
        state: 'merged',
        action: PR_ACTIONS.merged,
      },
    ]);
  });
});

describe('Detect Changes structural shape (AISDLC-953)', () => {
  const red = (name: string): PrCheck => ({ name, conclusion: 'failure' });
  const skipped = (name: string): PrCheck => ({ name, conclusion: 'success', skipped: true });
  const downstream = ['Build and Test', 'Lint', 'Attestation', 'Governance', 'Integration'].map(
    skipped,
  );
  const rollup = red('ai-sdlc/pr-ready');

  // Runs 38968818462 (PR 1701), 38970090869 (PR 1701 new head), 38968758154 (PR 1698):
  // Detect Changes plus issue-link failed, everything else skipped, no summaries.
  it.each([
    ['38968818462', [red('Detect Changes'), red('ai-sdlc/issue-link'), ...downstream, rollup]],
    ['38970090869', [red('Detect Changes'), red('ai-sdlc/issue-link'), ...downstream, rollup]],
    ['38968758154', [red('Detect Changes'), ...downstream, rollup]],
  ])('run %s is rate-limited with empty summaries', (_run, checks) => {
    expect(classifyPr({ ...base, checks }).state).toBe('rate-limited');
  });

  it('stays real-failure when a later gate job ran and failed', () => {
    const checks = [red('Detect Changes'), red('Build and Test'), ...downstream.slice(1), rollup];
    expect(classifyPr({ ...base, checks }).state).toBe('real-failure');
  });

  it('stays real-failure when a later gate job ran and passed', () => {
    const checks = [
      red('Detect Changes'),
      { name: 'Build and Test', conclusion: 'success' as const },
      rollup,
    ];
    expect(classifyPr({ ...base, checks }).state).toBe('real-failure');
  });

  it('is not the shape when Detect Changes did not fail', () => {
    const checks = [red('ai-sdlc/issue-link'), ...downstream, rollup];
    expect(classifyPr({ ...base, checks }).state).toBe('real-failure');
  });
});

describe('cancelled duplicate with passing sibling (AISDLC-724)', () => {
  const cancelled = (name: string): PrCheck => ({ name, conclusion: 'cancelled' });

  it('treats a cancelled run with a passing same-name sibling as passing', () => {
    const c = classifyPr({
      ...base,
      checks: [...green, cancelled('ai-sdlc/attestation')],
      mergeStateStatus: 'CLEAN',
      autoMergeArmed: true,
    });
    expect(c.state).toBe('armed-clean');
  });

  it('keeps a cancelled run that has no passing sibling', () => {
    const c = classifyPr({ ...base, checks: [ok('a'), cancelled('b')] });
    expect(c.state).toBe('cancelled-or-infra');
    expect(dropSupersededCancelled([cancelled('b')])).toHaveLength(1);
  });
});

describe('cancelled duplicate run with a newer run in progress (AISDLC-1382)', () => {
  it('a cancelled run plus a newer in-progress run for the same head is pending, not real-failure', () => {
    // PR #2919: run A was cancelled by concurrency (its jobs cancelled, its rollup red) while
    // run B for the same head was still in progress.
    const c = classifyPr({
      ...base,
      mergeStateStatus: 'BLOCKED',
      checks: [
        { name: 'Build & Test', conclusion: 'cancelled' },
        { name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'Build & Test: cancelled' },
        { name: 'Build & Test', conclusion: 'pending' },
        { name: 'ai-sdlc/pr-ready', conclusion: 'pending' },
      ],
    });
    expect(c.state).toBe('pending');
    expect(c.action).toBe('none');
  });

  it('keeps a failure with no running sibling of the same name', () => {
    const c = classifyPr({
      ...base,
      checks: [
        { name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'boom' },
        { name: 'Build & Test', conclusion: 'pending' },
      ],
    });
    expect(c.state).toBe('real-failure');
  });
});

describe('cancelled run superseded by a newer finished run (AISDLC-1462)', () => {
  const GATE = 'AI-SDLC PR Ready Gate';
  const row = (
    name: string,
    conclusion: PrCheck['conclusion'],
    runId: number,
    workflowName = GATE,
  ): PrCheck => ({ name, conclusion, runId, workflowName });

  it('reads the #3126 shape (cancelled run A red, newer run B green) as green, not real-failure', () => {
    // One push plus the ready flip started two gate runs for head 49f320a3; the concurrency
    // group cancelled run A (Backlog Drift cancelled, its pr-ready rollup failed), run B passed.
    const c = classifyPr({
      ...base,
      mergeStateStatus: 'CLEAN',
      autoMergeArmed: true,
      checks: [
        row('Backlog Drift', 'cancelled', 45950341394),
        row('ai-sdlc/pr-ready', 'failure', 45950341394),
        row('Backlog Drift', 'success', 45950342401),
        row('ai-sdlc/pr-ready', 'success', 45950342401),
      ],
    });
    expect(c.state).toBe('armed-clean');
  });

  it('still reads a failure of the NEWER run as real-failure', () => {
    const c = classifyPr({
      ...base,
      checks: [
        row('Backlog Drift', 'cancelled', 1),
        row('ai-sdlc/pr-ready', 'failure', 1),
        row('Backlog Drift', 'success', 2),
        row('ai-sdlc/pr-ready', 'failure', 2),
      ],
    });
    expect(c.state).toBe('real-failure');
  });

  it('keeps a failing row from a different workflow even when its run was cancelled', () => {
    const c = classifyPr({
      ...base,
      checks: [
        row('Build', 'cancelled', 1, 'Other'),
        row('ai-sdlc/pr-ready', 'failure', 1, 'Other'),
        row('ai-sdlc/pr-ready', 'success', 2),
      ],
    });
    expect(c.state).toBe('real-failure');
  });

  it('keeps a failure whose run was not cancelled, and a status without a run id', () => {
    const plain = dropSupersededCancelled([
      row('ai-sdlc/pr-ready', 'failure', 1),
      row('ai-sdlc/pr-ready', 'success', 2),
      { name: 'ai-sdlc/pr-ready', conclusion: 'failure' },
    ]);
    expect(plain.filter((c) => c.conclusion === 'failure')).toHaveLength(2);
  });
});

describe('cancelled run while the newer run has not reported the rollup (AISDLC-1712)', () => {
  const GATE = 'AI-SDLC PR Ready Gate';
  const OLD = 51480080508;
  const NEW = 51480082418;
  const row = (
    name: string,
    conclusion: PrCheck['conclusion'],
    runId: number,
    workflowName = GATE,
  ): PrCheck => ({ name, conclusion, runId, workflowName });
  const oldRed = [row('Build & Test', 'cancelled', OLD), row('ai-sdlc/pr-ready', 'failure', OLD)];
  const stateOf = (checks: PrCheck[], extra: Partial<PrFacts> = {}) =>
    classifyPr({ ...base, mergeStateStatus: 'BLOCKED', ...extra, checks }).state;

  it('reads the #3950 shape as pending, not real-failure', () => {
    expect(
      stateOf([...oldRed, row('Detect Changes', 'success', NEW), row('Lint', 'pending', NEW)]),
    ).toBe('pending');
  });

  it('is pending before the old rollup reports, so nothing is rerun', () => {
    expect(
      stateOf([row('Build & Test', 'cancelled', OLD), row('Detect Changes', 'pending', NEW)]),
    ).toBe('pending');
  });

  it('leaves a cancelled run with no newer run of its workflow as it was', () => {
    expect(stateOf(oldRed)).toBe('real-failure');
    expect(stateOf([row('Build & Test', 'cancelled', OLD)])).toBe('cancelled-or-infra');
    expect(stateOf([...oldRed, row('Other', 'pending', NEW, 'Other')])).toBe('real-failure');
  });

  it('keeps a failure of the newer run or of a run that was not cancelled', () => {
    const newer = row('Detect Changes', 'success', NEW);
    expect(stateOf([...oldRed, newer, row('ai-sdlc/pr-ready', 'failure', NEW)])).toBe(
      'real-failure',
    );
    expect(stateOf([...oldRed, row('Lint', 'failure', NEW)])).toBe('real-failure');
    expect(stateOf([row('ai-sdlc/pr-ready', 'failure', OLD), newer])).toBe('real-failure');
  });

  it('never touches a row of another workflow or one without a run id', () => {
    const other = row('ai-sdlc/pr-ready', 'failure', OLD, 'Other');
    const status: PrCheck = { name: 'ai-sdlc/status', conclusion: 'failure' };
    const out = dropSupersededCancelled([
      row('Build', 'cancelled', OLD, 'Other'),
      other,
      status,
      row('Detect Changes', 'pending', NEW),
    ]);
    expect(out).toContainEqual(other);
    expect(out).toContainEqual(status);
  });

  it('skips a cancelled middle run when a third run is in progress', () => {
    expect(
      stateOf([
        ...oldRed,
        row('Build & Test', 'cancelled', OLD + 1),
        row('ai-sdlc/pr-ready', 'failure', OLD + 1),
        row('Detect Changes', 'pending', NEW),
      ]),
    ).toBe('pending');
  });

  it.each([
    ['ready-to-flip', { draft: true, approvedVerdict: true }],
    ['armed-clean', { mergeStateStatus: 'CLEAN', autoMergeArmed: true }],
    ['merge-ready', { mergeStateStatus: 'CLEAN' }],
  ])('is not %s on the newer passing rows alone', (_label, extra) => {
    expect(stateOf([...oldRed, row('Detect Changes', 'success', NEW)], extra)).toBe('pending');
  });
});

describe('cancelled run with the higher id than the surviving run (AISDLC-1851)', () => {
  const GATE = 'AI-SDLC PR Ready Gate';
  // PR #4313, head ff89eda1b: two gate runs created in the same second, the higher id cancelled.
  const SURVIVOR = 52379120040;
  const CANCELLED = 52379120155;
  const row = (name: string, conclusion: PrCheck['conclusion'], runId: number): PrCheck => ({
    name,
    conclusion,
    runId,
    workflowName: GATE,
  });
  const red = [
    row('Build & Test', 'cancelled', CANCELLED),
    row('ai-sdlc/pr-ready', 'failure', CANCELLED),
  ];
  const stateOf = (checks: PrCheck[], extra: Partial<PrFacts> = {}) =>
    classifyPr({ ...base, mergeStateStatus: 'BLOCKED', ...extra, checks }).state;

  it('reads the #4313 rows (surviving run in progress) as pending', () => {
    expect(
      stateOf([
        ...red,
        row('Detect Changes', 'success', SURVIVOR),
        row('Build & Test', 'pending', SURVIVOR),
      ]),
    ).toBe('pending');
  });

  it('stays pending, never green, until the surviving run reports its rollup', () => {
    const jobs = [row('Build & Test', 'success', SURVIVOR), row('Lint', 'success', SURVIVOR)];
    expect(stateOf([...red, ...jobs], { draft: true, approvedVerdict: true })).toBe('pending');
  });

  it('is not a real failure once the surviving run has a passed rollup', () => {
    const passed = [
      row('Build & Test', 'success', SURVIVOR),
      row('ai-sdlc/pr-ready', 'success', SURVIVOR),
    ];
    expect(stateOf([...red, ...passed], { draft: true, approvedVerdict: true })).toBe(
      'ready-to-flip',
    );
  });

  it('is a real failure when a job of the surviving run failed', () => {
    expect(stateOf([...red, row('Build & Test', 'failure', SURVIVOR)])).toBe('real-failure');
    expect(stateOf([...red, row('Lint', 'failure', SURVIVOR)])).toBe('real-failure');
  });

  it('classifies a head whose runs were all cancelled as before', () => {
    const lowerCancelled = row('Build & Test', 'cancelled', SURVIVOR);
    expect(stateOf([...red, lowerCancelled])).toBe('real-failure');
    expect(stateOf([lowerCancelled, row('ai-sdlc/pr-ready', 'failure', SURVIVOR), ...red])).toBe(
      'real-failure',
    );
    expect(stateOf([lowerCancelled, row('Build & Test', 'cancelled', CANCELLED)])).toBe(
      'cancelled-or-infra',
    );
  });
});

describe('stale-base Backlog Drift (AISDLC-1140)', () => {
  const drift = (changedFiles: string[]) =>
    classifyPr({
      prNumber: 1,
      taskId: 'AISDLC-1133',
      changedFiles,
      checks: [
        {
          name: 'Backlog Drift',
          conclusion: 'failure',
          summary:
            'AISDLC-1132 ✗ Referenced file no longer exists: pipeline-cli/src/usage/transcript-inspect.ts',
        },
        { name: 'ai-sdlc/pr-ready', conclusion: 'failure', summary: 'Backlog Drift failed' },
      ],
    });

  it('reads a drift error on a task outside the diff as behind-or-dirty', () => {
    expect(drift(['backlog/tasks/aisdlc-1133 - x.md']).state).toBe('behind-or-dirty');
  });

  it('keeps real-failure when the PR touches the named task', () => {
    expect(drift(['backlog/tasks/aisdlc-1132 - y.md']).state).toBe('real-failure');
  });

  it('keeps real-failure when changed files are unknown', () => {
    expect(drift(undefined as never).state).toBe('real-failure');
  });

  it('does not treat AISDLC-11320 as AISDLC-1132', () => {
    expect(drift(['backlog/tasks/aisdlc-11320 - z.md']).state).toBe('behind-or-dirty');
  });
});

describe('cancelled row with an unexpanded matrix name (AISDLC-1895)', () => {
  const GATE = 'AI-SDLC PR Ready Gate';
  // PR #4396, head 95510d115: two gate runs four seconds apart, the first cancelled.
  const CANCELLED = 52479321617;
  const SURVIVOR = 52479330134;
  const UNEXPANDED = 'Build & Test (Node ${{ matrix.node-version }})';
  const row = (
    name: string,
    conclusion: PrCheck['conclusion'],
    runId: number,
    workflowName = GATE,
  ): PrCheck => ({ name, conclusion, runId, workflowName });
  const cancelled = [
    row(UNEXPANDED, 'cancelled', CANCELLED),
    row('ai-sdlc/pr-ready', 'failure', CANCELLED),
  ];
  const job = row('Build & Test (Node 22)', 'success', SURVIVOR);
  const passed = [job, row('ai-sdlc/pr-ready', 'success', SURVIVOR)];
  const stateOf = (checks: PrCheck[]) =>
    classifyPr({ ...base, mergeStateStatus: 'CLEAN', autoMergeArmed: true, checks }).state;

  it('is armed-clean once the replacing run has passed', () => {
    expect(stateOf([...cancelled, ...passed])).toBe('armed-clean');
  });

  it('is a real failure when the replacing rollup failed', () => {
    expect(stateOf([...cancelled, job, row('ai-sdlc/pr-ready', 'failure', SURVIVOR)])).toBe(
      'real-failure',
    );
  });

  it('is pending while the replacing run has no finished rollup', () => {
    expect(stateOf([...cancelled, job])).toBe('pending');
    expect(stateOf([...cancelled, job, row('ai-sdlc/pr-ready', 'pending', SURVIVOR)])).toBe(
      'pending',
    );
  });

  it('is unchanged without a replacing run, or when the replacing run was cancelled', () => {
    const lone = row(UNEXPANDED, 'cancelled', CANCELLED);
    expect(stateOf([lone])).toBe('cancelled-or-infra');
    expect(stateOf(cancelled)).toBe('real-failure');
    const both = [...cancelled, row('Lint', 'cancelled', SURVIVOR), passed[1]!];
    expect(stateOf(both)).toBe('cancelled-or-infra');
  });

  it('never drops a row of another workflow or one without a run id', () => {
    const other = row(UNEXPANDED, 'cancelled', CANCELLED, 'Other');
    const status: PrCheck = { name: UNEXPANDED, conclusion: 'cancelled' };
    const out = dropSupersededCancelled([other, status, ...passed]);
    expect(out).toContainEqual(other);
    expect(out).toContainEqual(status);
  });
});

describe('cancelled run replaced by a run with other job names (AISDLC-1966)', () => {
  const GATE = 'AI-SDLC PR Ready Gate';
  // PR #4458: the cancelled run has the unexpanded matrix job under its bare name.
  const CANCELLED = 52625196217;
  const SURVIVOR = 52625198443;
  const row = (
    name: string,
    conclusion: PrCheck['conclusion'],
    runId: number,
    workflowName = GATE,
  ): PrCheck => ({ name, conclusion, runId, workflowName });
  const cancelled = [
    row('Integration Tests', 'cancelled', CANCELLED),
    row('ai-sdlc/pr-ready', 'failure', CANCELLED),
  ];
  const jobs = [
    row('Integration Tests (pipeline-cli)', 'success', SURVIVOR),
    row('Integration Tests (orchestrator)', 'success', SURVIVOR),
  ];
  const passed = [...jobs, row('ai-sdlc/pr-ready', 'success', SURVIVOR)];
  const stateOf = (checks: PrCheck[]) =>
    classifyPr({ ...base, mergeStateStatus: 'CLEAN', autoMergeArmed: true, checks }).state;

  it('is armed-clean once the replacing run has passed', () => {
    expect(stateOf([...cancelled, ...passed])).toBe('armed-clean');
  });

  it('is a real failure when the replacing run failed', () => {
    expect(stateOf([...cancelled, ...jobs, row('ai-sdlc/pr-ready', 'failure', SURVIVOR)])).toBe(
      'real-failure',
    );
  });

  it('stays cancelled-or-infra without a replacing run, or for another workflow', () => {
    expect(stateOf([cancelled[0]!])).toBe('cancelled-or-infra');
    const other = row('Service archive (macOS)', 'cancelled', 1, 'Service archive');
    expect(stateOf([...cancelled, ...passed, other])).toBe('cancelled-or-infra');
  });
});
