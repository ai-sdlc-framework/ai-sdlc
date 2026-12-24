import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  claimNext,
  ensureBoardDirs,
  readInflightManifest,
  writeManifest,
} from '../dispatch/board.js';
import { completeTask } from '../dispatch/complete.js';
import type { DispatchManifest } from '../dispatch/types.js';
import { attachPlannerNote, formatResumeFeedback, PUSH_INSTRUCTION } from '../dispatch/resume.js';
import { reenter, type ReenterDeps } from './reenter.js';
import {
  actionCommands,
  QUEUE_REENTRY_ACTION,
  readLanding,
  reconcile,
  type ActionContext,
  type ActionResult,
  type ReconcilePr,
} from './reconcile.js';
import type { CommandRunner } from './types.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const TASK = 'AISDLC-950';
const BRANCH = 'ai-sdlc/aisdlc-950-the-real-branch';

let root: string;
let board: string;
let warnings: string[];
let calls: { file: string; args: readonly string[] }[];

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'reenter-'));
  board = path.join(root, '.ai-sdlc', 'dispatch');
  ensureBoardDirs(board);
  calls = [];
  warnings = [];
});
afterEach(() => removeFixtureDir(root));

function manifest(): DispatchManifest {
  return {
    schemaVersion: 'v1',
    taskId: TASK,
    branch: BRANCH,
    worktree: `.worktrees/${TASK.toLowerCase()}`,
    baseSha: 'abc1234',
    workerKind: 'in-session-agent',
    dispatchedAt: '2026-05-20T10:00:00.000Z',
    dispatchedBy: 'test',
    spec: { taskFile: 'backlog/tasks/x.md', verifyCommands: ['pnpm build'] },
  };
}

/** The task ran, opened PR 7 and failed: `failed/` holds the verdict and the manifest copy. */
function failTask(): void {
  writeManifest(board, manifest());
  claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-a' });
  completeTask(board, { taskId: TASK, outcome: 'failed', workerId: 'exec-a', prNumber: 7 });
}

interface View {
  sha?: string;
  merge?: string;
  state?: string;
  checks?: unknown[];
  origin?: string | null;
  runId?: string | null;
}

/** A GitHub stand-in: answers the PR read, records every other command. */
function gh(v: View = {}): CommandRunner {
  return (file, args) => {
    if (file === 'git' && args[0] === 'ls-remote') {
      if (v.origin === null) return { status: 128, stdout: '', stderr: 'no route' };
      const sha = v.origin ?? v.sha ?? 'aaaaaaa1111111';
      return { status: 0, stdout: `${sha}\trefs/heads/${BRANCH}\n`, stderr: '' };
    }
    if (args[0] === 'pr' && args[1] === 'view') {
      return {
        status: 0,
        stderr: '',
        stdout: JSON.stringify({
          number: 7,
          title: `feat: thing (${TASK})`,
          state: v.state ?? 'OPEN',
          headRefName: BRANCH,
          headRefOid: v.sha ?? 'aaaaaaa1111111',
          isDraft: true,
          mergeStateStatus: v.merge ?? 'BLOCKED',
          statusCheckRollup: v.checks ?? [
            {
              name: 'ai-sdlc/pr-ready',
              status: 'COMPLETED',
              conclusion: 'FAILURE',
              title: 'test foo > bar failed',
            },
          ],
        }),
      };
    }
    if (args[0] === 'run' && args[1] === 'list') {
      return { status: 0, stdout: v.runId === null ? '\n' : `${v.runId ?? '4242'}\n`, stderr: '' };
    }
    calls.push({ file, args });
    return { status: 0, stdout: '', stderr: '' };
  };
}

const deps = (run: CommandRunner): ReenterDeps => ({
  boardDir: board,
  run,
  cwd: root,
  reenteredBy: 'operator-dispatch',
  now: () => new Date('2026-10-15T10:00:00.000Z'),
  warn: (l) => warnings.push(l),
});

const queued = (): string[] => readdirSync(path.join(board, 'queue'));
const failedFiles = (): string[] =>
  readdirSync(path.join(board, 'failed')).filter((f) => f.startsWith(TASK));

describe('reenter, a real failure on the head', () => {
  it('writes one manifest naming the branch, head SHA and failing line', () => {
    failTask();
    const r = reenter({ target: '7' }, deps(gh()));
    expect(r).toMatchObject({ kind: 'manifest', pr: 7, taskId: TASK, headSha: 'aaaaaaa1111111' });
    expect(queued()).toEqual([`${TASK}.dispatch.json`]);
    const m = JSON.parse(
      readFileSync(path.join(board, 'queue', `${TASK}.dispatch.json`), 'utf-8'),
    ) as DispatchManifest;
    expect(m.branch).toBe(BRANCH);
    expect(m.resume).toMatchObject({
      prNumber: 7,
      prHeadRef: BRANCH,
      headSha: 'aaaaaaa1111111',
      failingLine: 'test foo > bar failed',
      resumedBy: 'operator-dispatch',
    });
    expect(m.resume?.note).toContain('test foo > bar failed');
    expect(calls).toEqual([]);
  });

  it('an executor that claims it works on the PR branch; no new branch is made', () => {
    failTask();
    reenter({ target: TASK }, deps(gh()));
    const claim = claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-b' });
    expect(claim.claimed).toBe(true);
    const held = readInflightManifest(board, TASK);
    expect(held?.branch).toBe(BRANCH);
    expect(held?.resume?.prHeadRef).toBe(BRANCH);
    expect(held?.resume?.branchGuessed).toBeUndefined();
  });

  it('moves the failed verdict and manifest to landing/<pr>/history/', () => {
    failTask();
    expect(failedFiles().length).toBeGreaterThan(0);
    reenter({ target: '7' }, deps(gh()));
    expect(failedFiles()).toEqual([]);
    const history = readdirSync(path.join(board, 'landing', '7', 'history'));
    expect(history.some((f) => f.startsWith(`${TASK}.verdict.json.`))).toBe(true);
    expect(history.some((f) => f.startsWith(`${TASK}.manifest.json.`))).toBe(true);
  });

  it('a reaped claim (diagnostic only) re-enters too', () => {
    failTask();
    const failed = path.join(board, 'failed');
    rmSync(path.join(failed, `${TASK}.verdict.json`));
    writeFileSync(path.join(failed, `${TASK}.diagnostic.json`), '{}');
    const r = reenter({ target: '7' }, deps(gh()));
    expect(r.kind).toBe('manifest');
    expect(failedFiles()).toEqual([]);
  });

  it('a failed verdict check orders a resume that carries forward, else reviews (RFC-0061)', () => {
    failTask();
    const r = reenter(
      { target: '7' },
      deps(
        gh({
          checks: [
            {
              name: 'ai-sdlc/attestation',
              status: 'COMPLETED',
              conclusion: 'FAILURE',
              title: 'no-record no verdict record for this head',
            },
          ],
        }),
      ),
    );
    expect(r.kind).toBe('manifest');
    expect(r.kind === 'manifest' && r.state).toBe('needs-re-review');
    expect(r.kind === 'manifest' && r.resume.resumeMode).toBeUndefined();
  });

  it('--push-only orders a push-only round on a green PR with no note (AISDLC-1139)', () => {
    failTask();
    const green = gh({ checks: [{ name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
    const r = reenter({ target: '7', pushOnly: true }, deps(green));
    expect(r.kind === 'manifest' && r.resume.resumeMode).toBe('push-only');
  });

  it('--developer-round sets resume.developerRound on the manifest (AISDLC-1053)', () => {
    failTask();
    const r = reenter({ target: '7', developerRound: true }, deps(gh()));
    expect(r.kind === 'manifest' && r.resume.developerRound).toBe(true);
  });

  it('an iterate-needed draft with nothing failing needs the note for a developer round (AISDLC-1656)', () => {
    writeManifest(board, manifest());
    claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-a' });
    completeTask(board, {
      taskId: TASK,
      outcome: 'iterate-needed',
      workerId: 'exec-a',
      prNumber: 7,
    });
    const pending = deps(gh({ checks: [] }));
    expect(() => reenter({ target: '7', developerRound: true }, pending)).toThrow(
      /nothing to re-enter/,
    );
    const r = reenter({ target: '7', developerRound: true, note: 'open finding' }, pending);
    expect(r.kind === 'manifest' && r.resume.developerRound).toBe(true);
  });

  it('a CI-round note rides the manifest with developerRound (AISDLC-1231)', () => {
    failTask();
    const note =
      'CI failed on PR #7 at head aaaaaaa. Failed step: test / Run unit tests.\nLog tail:\nboom';
    const r = reenter({ target: '7', developerRound: true, note }, deps(gh()));
    expect(r.kind === 'manifest' && r.resume.developerRound).toBe(true);
    expect(r.kind === 'manifest' && r.resume.note).toContain('Run unit tests');
  });

  it('without the flag the manifest carries no developerRound', () => {
    failTask();
    const r = reenter({ target: '7' }, deps(gh()));
    expect(r.kind === 'manifest' && r.resume.developerRound).toBeUndefined();
  });

  it('a DIRTY PR is a semantic conflict for an executor', () => {
    failTask();
    const r = reenter({ target: '7' }, deps(gh({ merge: 'DIRTY', checks: [] })));
    expect(r).toMatchObject({ kind: 'manifest', state: 'behind-or-dirty' });
    expect(calls).toEqual([]);
    const m = JSON.parse(
      readFileSync(path.join(board, 'queue', `${TASK}.dispatch.json`), 'utf-8'),
    ) as DispatchManifest;
    const note = JSON.stringify(m.resume);
    expect(note).toContain('rebase --abort');
    expect(note).toContain('escalate');
    expect(note).toContain('naming the files');
  });
});

describe('reenter, a machine action', () => {
  it('a BEHIND PR is rebased and no manifest is written', () => {
    failTask();
    const r = reenter({ target: '7' }, deps(gh({ merge: 'BEHIND' })));
    expect(r).toMatchObject({ kind: 'machine', action: 'rebase' });
    expect(calls).toEqual([{ file: 'gh', args: ['pr', 'update-branch', '7', '--rebase'] }]);
    expect(queued()).toEqual([]);
    expect(failedFiles().length).toBeGreaterThan(0);
  });

  it('a cancelled check is rerun on the head and no manifest is written', () => {
    const r = reenter(
      { target: '7' },
      deps(gh({ checks: [{ name: 'build', status: 'COMPLETED', conclusion: 'CANCELLED' }] })),
    );
    expect(r).toMatchObject({ kind: 'machine', action: 'rerun' });
    expect(calls).toEqual([{ file: 'gh', args: ['run', 'rerun', '4242', '--failed'] }]);
    expect(calls.flatMap((c) => c.args)).not.toContain('--commit');
    expect(queued()).toEqual([]);
  });

  it('falls back to executor re-entry only when no gate run id resolves', () => {
    failTask();
    const r = reenter(
      { target: '7' },
      deps(
        gh({
          runId: null,
          checks: [{ name: 'build', status: 'COMPLETED', conclusion: 'CANCELLED' }],
        }),
      ),
    );
    expect(r).toMatchObject({ kind: 'manifest', state: 'cancelled-or-infra' });
    expect(calls).toEqual([]);
  });

  it('reports a failing machine action and does not record it', () => {
    const bad: CommandRunner = (f, a) =>
      a[1] === 'view'
        ? gh({ merge: 'BEHIND' })(f, a)
        : { status: 1, stdout: '', stderr: 'rebase refused\nmore' };
    expect(() => reenter({ target: '7' }, deps(bad))).toThrow(/rebase of pull request #7 failed/);
    expect(existsSync(path.join(board, 'landing', '7', 'reentered.json'))).toBe(false);
  });
});

describe('reenter loop guard (AISDLC-883)', () => {
  it('refuses the same head twice, and allows it again after a new head', () => {
    failTask();
    reenter({ target: '7' }, deps(gh()));
    // The round failed again without a new push: the manifest and failure come back.
    claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-b' });
    completeTask(board, { taskId: TASK, outcome: 'failed', workerId: 'exec-b', prNumber: 7 });
    expect(() => reenter({ target: '7' }, deps(gh()))).toThrow(/loop guard: executor@aaaaaaa x2/);
    expect(queued()).toEqual([]);
    const r = reenter({ target: '7' }, deps(gh({ sha: 'bbbbbbb2222222' })));
    expect(r).toMatchObject({ kind: 'manifest', headSha: 'bbbbbbb2222222' });
  });

  it('guards a machine action on the same head too', () => {
    reenter({ target: '7' }, deps(gh({ merge: 'BEHIND' })));
    expect(() => reenter({ target: '7' }, deps(gh({ merge: 'BEHIND' })))).toThrow(/loop guard/);
    expect(calls).toHaveLength(1);
  });
});

describe('reenter loop guard release (AISDLC-1105)', () => {
  const round = (note: string, extra: Partial<Parameters<typeof reenter>[0]> = {}) =>
    ({ target: '7', developerRound: true, note, ...extra }) as Parameters<typeof reenter>[0];
  const answered = (taskId: string, lifecycle = 'answered') =>
    ({
      metadata: { id: 'DEC-0001', scope: 'workspace' },
      spec: { escalation: { taskId } },
      status: { lifecycle },
    }) as never;
  const guardEntries = (): { noteHash?: string; decision?: string }[] =>
    JSON.parse(readFileSync(path.join(board, 'landing', '7', 'reentered.json'), 'utf-8'));

  function again(): void {
    claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-b' });
    completeTask(board, { taskId: TASK, outcome: 'failed', workerId: 'exec-b', prNumber: 7 });
  }

  it('accepts a different developer-round note on the same head and records its hash', () => {
    failTask();
    reenter(round('first order'), deps(gh()));
    again();
    reenter(round('second order'), deps(gh()));
    const e = guardEntries();
    expect(e).toHaveLength(2);
    expect(e[0]?.noteHash).toMatch(/^[0-9a-f]{12}$/);
    expect(e[1]?.noteHash).not.toBe(e[0]?.noteHash);
  });

  it('still refuses the identical developer-round note on the same head', () => {
    failTask();
    reenter(round('same order'), deps(gh()));
    again();
    expect(() => reenter(round('same order'), deps(gh()))).toThrow(/loop guard/);
  });

  it('releases the guard on an answered decision scoped to the task', () => {
    failTask();
    reenter({ target: '7' }, deps(gh()));
    again();
    const d = { ...deps(gh()), resolveDecision: () => answered(TASK) };
    reenter({ target: '7', decisionId: 'DEC-0001' }, d);
    expect(guardEntries()[1]?.decision).toBe('DEC-0001');
  });

  it('refuses a release by an open, unrelated or missing decision', () => {
    failTask();
    reenter({ target: '7' }, deps(gh()));
    again();
    const run = (r: () => unknown) =>
      reenter(
        { target: '7', decisionId: 'DEC-0001' },
        { ...deps(gh()), resolveDecision: r as never },
      );
    expect(() => run(() => answered(TASK, 'open'))).toThrow(/not answered/);
    expect(() => run(() => answered('AISDLC-1'))).toThrow(/not scoped/);
    expect(() => run(() => null)).toThrow(/not found/);
    expect(queued()).toEqual([]);
  });

  it('matches the task id on a token boundary in the decision scope', () => {
    failTask();
    reenter({ target: '7' }, deps(gh()));
    again();
    const scoped = (scope: string) =>
      ({
        metadata: { id: 'DEC-0001', scope },
        spec: {},
        status: { lifecycle: 'answered' },
      }) as never;
    const run = (scope: string) =>
      reenter(
        { target: '7', decisionId: 'DEC-0001' },
        { ...deps(gh()), resolveDecision: () => scoped(scope) },
      );
    expect(() => run(`task:${TASK}0`)).toThrow(/not scoped/);
    expect(() => run(`task:${TASK}.2`)).toThrow(/not scoped/);
    expect(() => run(`task:${TASK}`)).not.toThrow();
  });

  it('refuses a decision already recorded for this head', () => {
    failTask();
    reenter({ target: '7' }, deps(gh()));
    again();
    const d = { ...deps(gh()), resolveDecision: () => answered(TASK) };
    reenter({ target: '7', decisionId: 'DEC-0001' }, d);
    again();
    expect(() => reenter({ target: '7', decisionId: 'DEC-0001' }, d)).toThrow(/already released/);
  });

  it('releases a decision with no prior guard entry and records it', () => {
    failTask();
    const d = { ...deps(gh()), resolveDecision: () => answered(TASK) };
    reenter({ target: '7', decisionId: 'DEC-0001' }, d);
    expect(guardEntries()).toHaveLength(1);
    expect(guardEntries()[0]?.decision).toBe('DEC-0001');
  });

  it('combines --decision with a developer-round note', () => {
    failTask();
    reenter(round('same order'), deps(gh()));
    again();
    const d = { ...deps(gh()), resolveDecision: () => answered(TASK) };
    reenter(round('same order', { decisionId: 'DEC-0001' }), d);
    const e = guardEntries();
    expect(e[1]?.decision).toBe('DEC-0001');
    expect(e[1]?.noteHash).toBe(e[0]?.noteHash);
  });
});

describe('reenter origin head (AISDLC-937)', () => {
  const ORIGIN = 'ccccccc3333333';
  const full = ORIGIN;

  it('a record that lags origin is accepted and the guard carries the origin head', () => {
    failTask();
    const r = reenter({ target: '7' }, deps(gh({ origin: ORIGIN })));
    expect(r).toMatchObject({ kind: 'manifest', headSha: full });
    const g = JSON.parse(
      readFileSync(path.join(board, 'landing', '7', 'reentered.json'), 'utf-8'),
    ) as { headSha: string }[];
    expect(g[0]?.headSha).toBe(full);
    expect(warnings).toEqual([]);
  });

  it('refuses the same origin head and route twice', () => {
    failTask();
    reenter({ target: '7' }, deps(gh({ origin: ORIGIN })));
    claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-b' });
    completeTask(board, { taskId: TASK, outcome: 'failed', workerId: 'exec-b', prNumber: 7 });
    expect(() => reenter({ target: '7' }, deps(gh({ origin: ORIGIN })))).toThrow(
      /loop guard: executor@ccccccc x2/,
    );
  });

  it('falls back to the recorded head and says so when ls-remote fails', () => {
    failTask();
    const r = reenter({ target: '7' }, deps(gh({ origin: null })));
    expect(r).toMatchObject({ kind: 'manifest', headSha: 'aaaaaaa1111111' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/ls-remote.*recorded head aaaaaaa/);
  });
});

describe('reenter refusals', () => {
  it('names nothing to do for a green or pending PR, unless a note orders a round', () => {
    failTask();
    const green = gh({ checks: [{ name: 'a', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
    expect(() => reenter({ target: '7' }, deps(green))).toThrow(/nothing to re-enter/);
    const r = reenter({ target: '7', note: 'Please recheck the docs' }, deps(green));
    expect(r.kind).toBe('manifest');
  });

  it('refuses merged and closed PRs, bad targets and unreadable PRs', () => {
    expect(() => reenter({ target: '7' }, deps(gh({ state: 'MERGED' })))).toThrow(/merged/);
    expect(() => reenter({ target: '7' }, deps(gh({ state: 'CLOSED' })))).toThrow(/closed/);
    expect(() => reenter({ target: 'nope' }, deps(gh()))).toThrow(/neither/);
    const fail: CommandRunner = () => ({ status: 1, stdout: '', stderr: 'x' });
    expect(() => reenter({ target: '7' }, deps(fail))).toThrow(/could not be read/);
    expect(() => reenter({ target: TASK }, deps(fail))).toThrow(/has no pull request/);
  });

  /** A runner for a PR-less task: no PR; the branch is on git (`exists`) or on neither side. */
  const prless = (exists: boolean): CommandRunner => {
    return (file, args) => {
      if (file === 'git' && args[0] === 'ls-remote') {
        return { status: exists ? 0 : 2, stdout: '', stderr: '' };
      }
      if (file === 'git' && args[0] === 'rev-parse') return { status: 1, stdout: '', stderr: '' };
      return { status: 1, stdout: '', stderr: 'none' };
    };
  };
  const failNoPr = (): void => {
    writeManifest(board, manifest());
    claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-a' });
    completeTask(board, { taskId: TASK, outcome: 'failed', workerId: 'exec-a' });
  };
  const queuedManifest = (): DispatchManifest =>
    JSON.parse(
      readFileSync(path.join(board, 'queue', `${TASK}.dispatch.json`), 'utf-8'),
    ) as DispatchManifest;

  it('a PR-less task whose branch exists takes --note into its resume slot (AISDLC-1203)', () => {
    failNoPr();
    const none = prless(true);
    expect(() => reenter({ target: TASK }, deps(none))).toThrow(/has no pull request/);
    expect(queued()).toEqual([]);
    const r = reenter({ target: TASK, note: 'raise the next-step timeout' }, deps(none));
    expect(r.kind).toBe('task-note');
    expect(r).not.toHaveProperty('fresh');
    expect(queued()).toEqual([`${TASK}.dispatch.json`]);
    expect(queuedManifest().resume?.note).toContain('raise the next-step timeout');
    expect(failedFiles()).toEqual([]);
  });

  it('a PR-less task that never ran is requeued fresh with the note (AISDLC-1626)', () => {
    failNoPr();
    const r = reenter({ target: TASK, note: 'raise the next-step timeout' }, deps(prless(false)));
    expect(r).toMatchObject({ kind: 'task-note', fresh: true });
    const m = queuedManifest();
    expect(m.resume).toBeUndefined();
    expect(m.note).toBe('raise the next-step timeout');
  });

  it('refuses a task with no verdict, writing nothing', () => {
    expect(() => reenter({ target: '7' }, deps(gh()))).toThrow(/not in done/);
    expect(queued()).toEqual([]);
    expect(existsSync(path.join(board, 'landing', '7', 'reentered.json'))).toBe(false);
  });
});

describe('reenter, local HEAD ahead of the PR head (AISDLC-946)', () => {
  const ahead = (): ReenterDeps => ({
    ...deps(gh({ merge: 'DIRTY', checks: [] })),
    resolveLocalAheadHead: () => 'bbbbbbb2222222',
  });

  it('routes to the executor with a push-pending note, keyed on the local HEAD', () => {
    failTask();
    const r = reenter({ target: '7' }, ahead());
    expect(r).toMatchObject({ kind: 'manifest', headSha: 'bbbbbbb2222222' });
    const m = JSON.parse(
      readFileSync(path.join(board, 'queue', `${TASK}.dispatch.json`), 'utf-8'),
    ) as DispatchManifest;
    expect(m.resume?.note).toContain('push pending');
    expect(m.resume?.note).toContain('lease-push');
  });

  it('is not blocked by a guard entry recorded for the unchanged PR head', () => {
    failTask();
    const guard = path.join(board, 'landing', '7', 'reentered.json');
    mkdirSync(path.dirname(guard), { recursive: true });
    writeFileSync(
      guard,
      JSON.stringify([
        { action: 'executor', headSha: 'aaaaaaa1111111', at: '2026-10-15T09:00:00Z' },
      ]),
    );
    expect(() => reenter({ target: '7' }, deps(gh({ merge: 'DIRTY', checks: [] })))).toThrow(
      /loop guard/,
    );
    expect(reenter({ target: '7' }, ahead())).toMatchObject({ kind: 'manifest' });
  });
});

describe('AISDLC-1454: a conflicted PR exhausting land-prep goes back to an executor', () => {
  const behind = () =>
    gh({
      merge: 'BEHIND',
      checks: [{ name: 'ai-sdlc/pr-ready', status: 'COMPLETED', conclusion: 'SUCCESS' }],
    });
  const pr = (over: Partial<ReconcilePr> = {}): ReconcilePr => ({
    prNumber: 7,
    taskId: TASK,
    title: `feat: thing (${TASK})`,
    headBranch: BRANCH,
    headSha: 'aaaaaaa1111111',
    draft: false,
    mergeStateStatus: 'BEHIND',
    checks: [{ name: 'ai-sdlc/pr-ready', conclusion: 'success' }],
    ...over,
  });
  const queued = () => readdirSync(path.join(board, 'queue')).filter((f) => f.endsWith('.json'));

  it('--executor-round writes one manifest for a BEHIND PR instead of the machine rebase', () => {
    failTask();
    const r = reenter({ target: '7', executorRound: true }, deps(behind()));
    expect(r.kind).toBe('manifest');
    expect(calls.some((c) => c.args.includes('update-branch'))).toBe(false);
    expect(queued()).toEqual([`${TASK}.dispatch.json`]);
    expect(() => reenter({ target: '7', executorRound: true }, deps(behind()))).toThrow(
      /loop guard: reentry@aaaaaaa/,
    );
  });

  it('claim released, land-prep failed x2: one queued re-entry and the route names it', () => {
    failTask();
    const executed: string[] = [];
    const execute = (ctx: ActionContext): ActionResult => {
      executed.push(ctx.action);
      if (ctx.action === QUEUE_REENTRY_ACTION) {
        reenter({ target: String(ctx.pr), executorRound: true }, deps(behind()));
        return { ran: true };
      }
      return { ran: true, failed: true };
    };
    const opts = { boardDir: board, execute, now: () => new Date('2026-10-15T10:00:00.000Z') };
    reconcile([pr()], opts);
    const second = reconcile([pr()], opts);
    expect(executed).toEqual(['land-prep', 'land-prep', QUEUE_REENTRY_ACTION]);
    expect(queued()).toEqual([`${TASK}.dispatch.json`]);
    const routed = second.acted.filter((a) => a.action === 'route-to-planner');
    expect(routed).toHaveLength(1);
    expect(routed[0]!.note).toContain('re-entry queued for an executor');
    expect(readLanding(board, 7)?.reentry).toMatchObject({
      status: 'queued',
      headSha: 'aaaaaaa1111111',
    });
    // Later passes queue nothing more and send nothing more.
    const third = reconcile([pr({ manifestState: 'queue' })], opts);
    expect(executed).toHaveLength(3);
    expect(third.acted.filter((a) => a.action === 'route-to-planner')).toHaveLength(0);
    expect(queued()).toHaveLength(1);
  });

  it('the queue-reentry action runs reenter --executor-round on the board', () => {
    const cmds = actionCommands(
      {
        pr: 7,
        taskId: TASK,
        kind: 'task',
        action: QUEUE_REENTRY_ACTION,
        state: 'behind-or-dirty',
        boardDir: board,
      },
      '/bin',
    );
    expect(cmds?.[0]?.args).toEqual([
      path.join('/bin', 'cli-dispatch.mjs'),
      'reenter',
      '7',
      '--executor-round',
      '--board-dir',
      board,
    ]);
  });

  it('a live executor claim keeps the PR: nothing is queued', () => {
    const executed: string[] = [];
    const execute = (ctx: ActionContext): ActionResult => {
      executed.push(ctx.action);
      return { ran: true, failed: true };
    };
    const opts = { boardDir: board, execute, now: () => new Date('2026-10-15T10:00:00.000Z') };
    const facts = [pr({ manifestState: 'inflight', executor: 'exec-a' })];
    reconcile(facts, opts);
    const second = reconcile(facts, opts);
    expect(executed).toEqual(['land-prep', 'land-prep']);
    expect(readLanding(board, 7)?.reentry).toBeUndefined();
    const note = second.acted.find((a) => a.action === 'route-to-planner')?.note ?? '';
    expect(note).not.toContain('re-entry');
  });

  it('an already queued manifest is named, not duplicated', () => {
    const executed: string[] = [];
    const execute = (ctx: ActionContext): ActionResult => {
      executed.push(ctx.action);
      return { ran: true, failed: true };
    };
    const opts = { boardDir: board, execute, now: () => new Date('2026-10-15T10:00:00.000Z') };
    reconcile([pr({ manifestState: 'queue' })], opts);
    const second = reconcile([pr({ manifestState: 'queue' })], opts);
    expect(executed).toEqual(['land-prep', 'land-prep']);
    expect(readLanding(board, 7)?.reentry?.status).toBe('queued');
    const note = second.acted.find((a) => a.action === 'route-to-planner')?.note ?? '';
    expect(note).toContain('re-entry queued');
  });

  it('a re-entry that cannot be queued says the planner decides, then re-enters', () => {
    const execute = (ctx: ActionContext): ActionResult =>
      ctx.action === QUEUE_REENTRY_ACTION
        ? { ran: false, failed: true, note: 'not in done/' }
        : { ran: true, failed: true };
    const opts = { boardDir: board, execute, now: () => new Date('2026-10-15T10:00:00.000Z') };
    reconcile([pr({ mergeStateStatus: 'BEHIND' })], opts);
    const second = reconcile([pr({ mergeStateStatus: 'BEHIND' })], opts);
    const note = second.acted.find((a) => a.action === 'route-to-planner')?.note ?? '';
    expect(note).toContain('planner decision needed');
    expect(note).toContain('not in done/');
    expect(note).toContain('--executor-round');
    expect(readLanding(board, 7)?.reentry?.status).toBe('failed');
  });

  it('a planner note rides on the queued re-entry; the executor gets it and pushes from its worktree', () => {
    failTask();
    reenter({ target: '7', executorRound: true }, deps(behind()));
    attachPlannerNote(board, TASK, 'Keep both exports in index.ts; main renamed the helper.');
    claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-b' });
    const resume = readInflightManifest(board, TASK)?.resume;
    expect(resume?.plannerNote).toContain('Keep both exports');
    expect(resume?.developerRound).toBe(true);
    const text = formatResumeFeedback(resume!);
    expect(text).toContain('Planner resolution');
    expect(text).toContain('Keep both exports');
    expect(text).toContain('push from this worktree');
    expect(resume?.note).toContain(PUSH_INSTRUCTION);
    // Claimed: the planner can no longer change the round.
    expect(() => attachPlannerNote(board, TASK, 'another note')).toThrow(/inflight/);
  });

  it('a planner note needs a queued re-entry and prose', () => {
    expect(() => attachPlannerNote(board, TASK, 'resolve it')).toThrow(/no queued re-entry/);
    failTask();
    reenter({ target: '7', executorRound: true }, deps(behind()));
    expect(() => attachPlannerNote(board, TASK, '   ')).toThrow(/needs text/);
    expect(() => attachPlannerNote(board, TASK, 'git push --force')).toThrow(/prose/);
    expect(() => attachPlannerNote(board, TASK, 'x'.repeat(4001))).toThrow(/at most/);
  });
});

describe('AISDLC-1595: a conflict under a live executor claim is handed over in-session', () => {
  it('queues no manifest and records the guard entry', () => {
    writeManifest(board, manifest());
    claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-a' });
    const r = reenter(
      { target: '7', executorRound: true },
      deps(gh({ merge: 'DIRTY', checks: [] })),
    );
    expect(r).toMatchObject({ kind: 'machine', action: 'in-session', state: 'behind-or-dirty' });
    expect(queued()).toEqual([]);
    expect(calls.some((c) => c.args.includes('update-branch'))).toBe(false);
  });
});

describe('AISDLC-1715: a sender note is carried out by a developer', () => {
  it('a note orders a developer round with no round flag and on a BEHIND PR', () => {
    failTask();
    const r = reenter({ target: '7', note: 'open finding' }, deps(gh({ merge: 'BEHIND' })));
    expect(r.kind === 'manifest' && r.resume.developerRound).toBe(true);
    expect(calls.some((c) => c.args.includes('update-branch'))).toBe(false);
  });

  it('push-only with a note orders no developer round', () => {
    failTask();
    const r = reenter({ target: '7', note: 'ship it', pushOnly: true }, deps(gh()));
    expect(r.kind === 'manifest' && r.resume.resumeMode).toBe('push-only');
    expect(r.kind === 'manifest' && r.resume.developerRound).toBeUndefined();
  });

  it('refuses a note for a conflicted PR under a live claim instead of dropping it', () => {
    writeManifest(board, manifest());
    claimNext(board, 'in-session-agent', undefined, { workerId: 'exec-a' });
    expect(() =>
      reenter({ target: '7', note: 'open finding' }, deps(gh({ merge: 'DIRTY', checks: [] }))),
    ).toThrow(/inflight/);
  });
});
