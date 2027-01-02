import { checkFollowups } from '../backlog/followup-rule.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { format } from 'prettier';
import { buildFinalSummary, finalizeTask, moveTaskToCompleted } from './10-finalize.js';
import { cleanupTmpProject, makeTmpProject, writeTaskFile } from '../__test-helpers/make-task.js';
import { FakeRunner, ok } from '../__test-helpers/fake-runner.js';
import type { AggregatedVerdict, DeveloperReturn, TaskSpec } from '../types.js';

let tmp: string;
beforeEach(() => {
  tmp = makeTmpProject();
});
afterEach(() => {
  cleanupTmpProject(tmp);
});

const task: TaskSpec = {
  id: 'AISDLC-1',
  title: 'demo',
  status: 'In Progress',
  acceptanceCriteria: ['a', 'b', 'c'],
  acceptanceCriteriaChecked: [false, false, false],
  description: 'desc',
  rawBody: '',
  filePath: '',
};

const dev: DeveloperReturn = {
  summary: 'shipped X',
  filesChanged: ['a.ts', 'b.ts'],
  commitSha: 'abc1234',
  verifications: { build: 'passed', test: 'passed', lint: 'passed', format: 'passed' },
  acceptanceCriteriaMet: [1, 2, 3],
  notes: 'no follow-up needed',
};

/** A task file `prettier --check` (default config) accepts as is. */
const PRETTIER_CLEAN_TASK = [
  '---',
  'id: AISDLC-7',
  'title: seven',
  'status: In Progress',
  '---',
  '',
  '## Description',
  '',
  'Demo.',
  '',
  '## Acceptance Criteria',
  '',
  '<!-- AC:BEGIN -->',
  '',
  '- [ ] #1 a',
  '',
  '<!-- AC:END -->',
  '',
].join('\n');

function approved(): AggregatedVerdict {
  return {
    approved: true,
    decision: 'APPROVED',
    counts: { critical: 0, major: 0, minor: 0, suggestion: 0 },
    verdicts: [],
    harnessNote: '',
    summary: 'APPROVED',
  };
}

function blocked(): AggregatedVerdict {
  return {
    approved: false,
    decision: 'CHANGES_REQUESTED',
    counts: { critical: 1, major: 0, minor: 0, suggestion: 0 },
    verdicts: [],
    harnessNote: '',
    summary: 'CHANGES_REQUESTED',
  };
}

describe('Step 10 — buildFinalSummary', () => {
  it('carries the before-push marker only when the pipeline opened the PR (AISDLC-1365)', () => {
    const o = {
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: dev,
      verdict: approved(),
      iterations: 1,
    };
    const marked = buildFinalSummary({ ...o, prOpenedByPipeline: true }).finalSummary;
    expect(marked).toContain('written before the pipeline pushed this branch');
    expect(marked.indexOf('written before')).toBeLessThan(marked.indexOf('shipped X'));
    expect(buildFinalSummary(o).finalSummary).not.toContain('written before the pipeline pushed');
  });

  it('renders the canonical CLAUDE.md template', () => {
    const r = buildFinalSummary({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: dev,
      verdict: approved(),
      iterations: 1,
    });
    expect(r.acceptanceCriteriaCheck).toEqual([1, 2, 3]);
    expect(r.finalSummary).toContain('## Summary');
    expect(r.finalSummary).toContain('shipped X');
    expect(r.finalSummary).toContain('- a.ts');
    expect(r.finalSummary).toContain('passed');
    expect(r.finalSummary).toContain('## Follow-up');
  });

  it('keeps acceptanceCriteriaCheck empty when developer reports none', () => {
    const r = buildFinalSummary({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: { ...dev, acceptanceCriteriaMet: [] },
      verdict: approved(),
      iterations: 1,
    });
    expect(r.acceptanceCriteriaCheck).toEqual([]);
  });

  it('counts criteria already ticked in the task file as met', () => {
    const r = buildFinalSummary({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      task: { ...task, acceptanceCriteriaChecked: [true, false, true] },
      developerReturn: { ...dev, acceptanceCriteriaMet: [] },
      verdict: approved(),
      iterations: 1,
    });
    expect(r.acceptanceCriteriaCheck).toEqual([1, 3]);
  });

  it('keeps only valid, deduped, sorted acceptance criteria indices', () => {
    const r = buildFinalSummary({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: { ...dev, acceptanceCriteriaMet: [3, 2, 2, 0, 9, 1.5] },
      verdict: approved(),
      iterations: 1,
    });
    expect(r.acceptanceCriteriaCheck).toEqual([2, 3]);
  });

  it('reports no criteria as satisfied for a task with zero criteria', () => {
    const r = buildFinalSummary({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      task: { ...task, acceptanceCriteria: [], acceptanceCriteriaChecked: [] },
      developerReturn: { ...dev, acceptanceCriteriaMet: [] },
      verdict: approved(),
      iterations: 1,
    });
    expect(r.acceptanceCriteriaCheck).toEqual([]);
  });

  it('appends harness note when present', () => {
    const r = buildFinalSummary({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: dev,
      verdict: { ...approved(), harnessNote: '⚠ test note' },
      iterations: 1,
    });
    expect(r.finalSummary).toContain('⚠ test note');
  });
});

describe('Step 10 — reviews line (AISDLC-1369)', () => {
  const run = (verdict: AggregatedVerdict) =>
    buildFinalSummary({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: dev,
      verdict,
      iterations: 1,
    }).finalSummary;

  it('states the actual count and harness of each reviewer', () => {
    const out = run({
      ...approved(),
      verdicts: [
        { agentId: 'code-reviewer', harness: 'claude-code', approved: true, findings: [] },
        {
          agentId: 'test-reviewer',
          harness: 'claude-code',
          plannedHarness: 'codex',
          approved: true,
          findings: [],
        },
      ],
    });
    expect(out).toContain('- 2 reviews approved');
    expect(out).toContain('code-reviewer=claude-code');
    expect(out).toContain('test-reviewer=claude-code (fell back from codex)');
    expect(out).not.toContain('3 parallel');
  });

  it('has no "(;" fragment without a harness note', () => {
    const out = run({
      ...approved(),
      verdicts: [{ agentId: 'code-reviewer', harness: 'codex', approved: true, findings: [] }],
    });
    expect(out).toContain('- 1 review approved (harness: code-reviewer=codex)');
    expect(out).not.toContain('(;');
    expect(run({ ...approved(), harnessNote: 'note' })).toContain('- 0 reviews approved (note)');
  });
});

describe('Step 10 — follow-up section (AISDLC-997)', () => {
  const base = {
    taskId: 'AISDLC-1',
    workDir: tmp,
    worktreePath: tmp,
    task,
    verdict: approved(),
    iterations: 1,
  };

  it('never copies notes under Follow-up and writes (none)', () => {
    const r = buildFinalSummary({
      ...base,
      developerReturn: { ...dev, notes: 'para one\n\nSome prose follow-up here' },
    });
    expect(r.finalSummary.split('## Follow-up')[1]).toBe('\n\n(none)\n');
    expect(checkFollowups(r.finalSummary).ok).toBe(true);
  });

  it('renders followups as a list', () => {
    const r = buildFinalSummary({
      ...base,
      developerReturn: { ...dev, followups: ['AISDLC-5', 'declined: not worth doing now'] },
    });
    expect(r.finalSummary).toContain(
      '## Follow-up\n\n- AISDLC-5\n- declined: not worth doing now\n',
    );
  });

  it('finalizeTask fails closed on a bad followups entry', async () => {
    await expect(
      finalizeTask({
        ...base,
        developerReturn: { ...dev, followups: ['someday refactor this'] },
      }),
    ).rejects.toThrow(/someday refactor this/);
  });
});

describe('Step 10 — moveTaskToCompleted', () => {
  it('moves the file from tasks/ to completed/', () => {
    const path = writeTaskFile(tmp, { id: 'AISDLC-2', title: 'm', status: 'In Progress' });
    const dest = moveTaskToCompleted(path);
    expect(dest).toBe(join(tmp, 'backlog', 'completed', 'aisdlc-2 - m.md'));
    expect(existsSync(dest)).toBe(true);
    expect(existsSync(path)).toBe(false);
  });
});

/** A referencing task in every list style, plus body text that must not change. */
function referencingTask(dir: 'tasks' | 'completed'): string {
  const at = `backlog/${dir}`;
  return [
    '---',
    'id: AISDLC-31',
    'title: refers',
    'status: To Do',
    'references:',
    `  - ${at}/aisdlc-30 - a b.md`,
    `  - '${at}/aisdlc-30 - a b.md'`,
    '  - >-',
    `    ${at}/aisdlc-30 - a`,
    '    b.md',
    '  - backlog/tasks/aisdlc-30 - a b.md.bak',
    'priority: medium',
    '---',
    '',
    'See backlog/tasks/aisdlc-30 - a b.md',
    '',
  ].join('\n');
}

describe('Step 10 — references to a moved task (AISDLC-1727)', () => {
  const setup = (): string => {
    // Written by hand: the fixture helper slugifies the spaces out of the name.
    writeFileSync(
      join(tmp, 'backlog', 'tasks', 'aisdlc-30 - a b.md'),
      '---\nid: AISDLC-30\ntitle: a b\nstatus: In Progress\n---\n',
    );
    const other = join(tmp, 'backlog', 'tasks', 'aisdlc-31 - refers.md');
    writeFileSync(other, referencingTask('tasks'));
    return other;
  };

  it.each([false, true])(
    'finalizeTask repoints only the matching entries (atomic: %s)',
    async (useAtomicCompletion) => {
      const other = setup();
      // The moved segment is the only change; the near-miss entry and body stay.
      const expected = referencingTask('completed');
      const r = await finalizeTask({
        taskId: 'AISDLC-30',
        workDir: tmp,
        worktreePath: tmp,
        task,
        developerReturn: dev,
        verdict: approved(),
        iterations: 1,
        runner: new FakeRunner().toRunner(),
        skipCommit: true,
        useAtomicCompletion,
      });
      expect(readFileSync(other, 'utf8')).toBe(expected);
      expect(r.referenceFilesUpdated).toEqual(['backlog/tasks/aisdlc-31 - refers.md']);
    },
  );

  it('changes no other file when nothing refers to the task', () => {
    const path = writeTaskFile(tmp, { id: 'AISDLC-32', title: 'alone', status: 'In Progress' });
    const other = join(tmp, 'backlog', 'tasks', 'aisdlc-31 - refers.md');
    writeFileSync(other, referencingTask('tasks'));
    const updated: string[] = [];
    moveTaskToCompleted(path, updated);
    expect(updated).toEqual([]);
    expect(readFileSync(other, 'utf8')).toBe(referencingTask('tasks'));
  });
});

describe('Step 10 — finalizeTask', () => {
  it('skips entirely when verdict is not APPROVED', async () => {
    const r = await finalizeTask({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: dev,
      verdict: blocked(),
      iterations: 2,
      skipCommit: true,
    });
    expect(r.skipped).toBe(true);
    expect(r.choreCommitSha).toBeNull();
  });

  it('flips status to Done + moves file when APPROVED', async () => {
    writeTaskFile(tmp, { id: 'AISDLC-3', title: 'three', status: 'In Progress' });
    const fake = new FakeRunner();
    const r = await finalizeTask({
      taskId: 'AISDLC-3',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: dev,
      verdict: approved(),
      iterations: 1,
      runner: fake.toRunner(),
      skipCommit: true,
    });
    expect(r.skipped).toBe(false);
    expect(r.acceptanceCriteriaCheck).toEqual([1, 2, 3]);
    expect(r.outstandingAcceptanceCriteria).toEqual([]);
    const completedPath = join(tmp, 'backlog', 'completed', 'aisdlc-3 - three.md');
    expect(existsSync(completedPath)).toBe(true);
    expect(readFileSync(completedPath, 'utf8')).toContain('status: Done');
  });

  it('leaves the task open with empty acceptanceCriteriaMet (no criteria evidence)', async () => {
    const taskPath = writeTaskFile(tmp, {
      id: 'AISDLC-8',
      title: 'eight',
      status: 'In Progress',
    });
    const r = await finalizeTask({
      taskId: 'AISDLC-8',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: { ...dev, acceptanceCriteriaMet: [] },
      verdict: approved(),
      iterations: 1,
      runner: new FakeRunner().toRunner(),
      skipCommit: true,
    });
    expect(r.acceptanceCriteriaCheck).toEqual([]);
    expect(r.outstandingAcceptanceCriteria).toEqual([1, 2, 3]);
    expect(r.skipped).toBe(true);
    expect(existsSync(taskPath)).toBe(true);
    expect(existsSync(join(tmp, 'backlog', 'completed', 'aisdlc-8 - eight.md'))).toBe(false);
    expect(readFileSync(taskPath, 'utf8')).not.toContain('status: Done');
  });

  it('completes when prior ticks plus developer evidence cover every criterion', async () => {
    const taskPath = writeTaskFile(tmp, {
      id: 'AISDLC-13',
      title: 'thirteen',
      status: 'In Progress',
      acceptanceCriteria: ['first', 'second'],
      acceptanceCriteriaChecked: [true, false],
    });
    const priorTickedTask: TaskSpec = {
      ...task,
      id: 'AISDLC-13',
      acceptanceCriteria: ['first', 'second'],
      acceptanceCriteriaChecked: [true, false],
    };
    const r = await finalizeTask({
      taskId: 'AISDLC-13',
      workDir: tmp,
      worktreePath: tmp,
      task: priorTickedTask,
      developerReturn: { ...dev, acceptanceCriteriaMet: [2] },
      verdict: approved(),
      iterations: 1,
      runner: new FakeRunner().toRunner(),
      skipCommit: true,
    });
    expect(r.acceptanceCriteriaCheck).toEqual([1, 2]);
    expect(r.outstandingAcceptanceCriteria).toEqual([]);
    expect(r.skipped).toBe(false);
    expect(existsSync(taskPath)).toBe(false);
    expect(
      readFileSync(join(tmp, 'backlog', 'completed', 'aisdlc-13 - thirteen.md'), 'utf8'),
    ).toContain('status: Done');
  });

  it('checks only reported criteria and blocks Done while others remain outstanding', async () => {
    const taskPath = writeTaskFile(tmp, {
      id: 'AISDLC-10',
      title: 'ten',
      status: 'In Progress',
    });
    const r = await finalizeTask({
      taskId: 'AISDLC-10',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: { ...dev, acceptanceCriteriaMet: [2] },
      verdict: approved(),
      iterations: 1,
      runner: new FakeRunner().toRunner(),
      skipCommit: true,
    });
    expect(r.acceptanceCriteriaCheck).toEqual([2]);
    expect(r.outstandingAcceptanceCriteria).toEqual([1, 3]);
    expect(r.skipped).toBe(true);
    expect(existsSync(taskPath)).toBe(true);
    expect(existsSync(join(tmp, 'backlog', 'completed', 'aisdlc-10 - ten.md'))).toBe(false);
    expect(readFileSync(taskPath, 'utf8')).not.toContain('status: Done');
  });

  it('completes a task with zero acceptance criteria', async () => {
    writeTaskFile(tmp, {
      id: 'AISDLC-11',
      title: 'eleven',
      status: 'In Progress',
      acceptanceCriteria: [],
    });
    const zeroTask: TaskSpec = { ...task, acceptanceCriteria: [], acceptanceCriteriaChecked: [] };
    const r = await finalizeTask({
      taskId: 'AISDLC-11',
      workDir: tmp,
      worktreePath: tmp,
      task: zeroTask,
      developerReturn: { ...dev, acceptanceCriteriaMet: [] },
      verdict: approved(),
      iterations: 1,
      runner: new FakeRunner().toRunner(),
      skipCommit: true,
    });
    expect(r.skipped).toBe(false);
    expect(r.acceptanceCriteriaCheck).toEqual([]);
    expect(r.outstandingAcceptanceCriteria).toEqual([]);
    const completedPath = join(tmp, 'backlog', 'completed', 'aisdlc-11 - eleven.md');
    expect(existsSync(completedPath)).toBe(true);
    expect(readFileSync(completedPath, 'utf8')).toContain('status: Done');
  });

  it('preserves the already-completed resume behavior even without a fresh evidence list', async () => {
    writeTaskFile(tmp, {
      id: 'AISDLC-12',
      title: 'twelve',
      status: 'Done',
      completed: true,
    });
    const r = await finalizeTask({
      taskId: 'AISDLC-12',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: { ...dev, acceptanceCriteriaMet: [] },
      verdict: approved(),
      iterations: 1,
      runner: new FakeRunner().toRunner(),
      skipCommit: true,
      resume: true,
    });
    expect(r.skipped).toBe(false);
    expect(r.outstandingAcceptanceCriteria).toEqual([]);
    expect(existsSync(join(tmp, 'backlog', 'completed', 'aisdlc-12 - twelve.md'))).toBe(true);
  });

  it('runs git add + commit when skipCommit is false', async () => {
    writeTaskFile(tmp, { id: 'AISDLC-4', title: 'four', status: 'In Progress' });
    const fake = new FakeRunner()
      .on(/^git add/, ok())
      .on(/^git commit/, ok())
      .on(/^git rev-parse --short HEAD/, ok('1234567\n'));
    const r = await finalizeTask({
      taskId: 'AISDLC-4',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: dev,
      verdict: approved(),
      iterations: 1,
      runner: fake.toRunner(),
    });
    expect(r.choreCommitSha).toBe('1234567');
  });

  it('throws when task file is absent', async () => {
    await expect(
      finalizeTask({
        taskId: 'AISDLC-NOPE',
        workDir: tmp,
        worktreePath: tmp,
        task,
        developerReturn: dev,
        verdict: approved(),
        iterations: 1,
        skipCommit: true,
      }),
    ).rejects.toThrow(/cannot locate task file/);
  });

  // ── AISDLC-1430: the completed file stays prettier-clean ──────

  it('AISDLC-1430: buildFinalSummary sets a blank line after each heading and before the reviews line', () => {
    const { finalSummary } = buildFinalSummary({
      taskId: 'AISDLC-1',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: dev,
      verdict: approved(),
      iterations: 1,
    });
    for (const h of ['Summary', 'Changes', 'Design decisions', 'Verification', 'Follow-up']) {
      expect(finalSummary).toContain(`## ${h}\n\n`);
    }
    expect(finalSummary).toMatch(/— passed\n\n- 0 reviews approved\n/);
  });

  for (const useAtomicCompletion of [false, true]) {
    it(`AISDLC-1430: the completed task file passes prettier --check (useAtomicCompletion=${useAtomicCompletion})`, async () => {
      const src = join(tmp, 'backlog', 'tasks', 'aisdlc-7 - seven.md');
      writeFileSync(src, PRETTIER_CLEAN_TASK, 'utf8');
      expect(await format(PRETTIER_CLEAN_TASK, { parser: 'markdown' })).toBe(PRETTIER_CLEAN_TASK);
      await finalizeTask({
        taskId: 'AISDLC-7',
        workDir: tmp,
        worktreePath: tmp,
        task,
        developerReturn: dev,
        verdict: approved(),
        iterations: 1,
        runner: new FakeRunner().toRunner(),
        skipCommit: true,
        useAtomicCompletion,
      });
      const out = readFileSync(join(tmp, 'backlog', 'completed', 'aisdlc-7 - seven.md'), 'utf8');
      expect(out).toContain('status: Done');
      expect(await format(out, { parser: 'markdown' })).toBe(out);
    });
  }

  // ── AISDLC-202.3 AC #3 + #4: Codex path uses atomic completion ──────

  it('AC #3: useAtomicCompletion uses completeTaskAtomically (task in exactly one backlog location)', async () => {
    // Regression guard for the AISDLC-201 / AISDLC-203 duplicate-record bug:
    // before AISDLC-203, the Codex workflow copied the completed file without
    // deleting the original, leaving the task in BOTH tasks/ and completed/.
    // This test asserts that useAtomicCompletion guarantees single-location.
    writeTaskFile(tmp, { id: 'AISDLC-5', title: 'five', status: 'In Progress' });
    const fake = new FakeRunner();
    const r = await finalizeTask({
      taskId: 'AISDLC-5',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: dev,
      verdict: approved(),
      iterations: 1,
      runner: fake.toRunner(),
      skipCommit: true,
      useAtomicCompletion: true,
    });
    expect(r.skipped).toBe(false);
    const completedPath = join(tmp, 'backlog', 'completed', 'aisdlc-5 - five.md');
    const tasksPath = join(tmp, 'backlog', 'tasks', 'aisdlc-5 - five.md');
    // AC #4: task exists in EXACTLY ONE backlog location — completed/.
    expect(existsSync(completedPath)).toBe(true);
    expect(existsSync(tasksPath)).toBe(false);
    expect(readFileSync(completedPath, 'utf8')).toContain('status: Done');
  });

  // ── AISDLC-393 — gh-issue source skips backlog file move/patch ──────

  it('AISDLC-393: gh-issue source skips tasks/→completed/ move (no file exists)', async () => {
    // No backlog file is staged — the issue is the source of truth and
    // there's nothing to move. The previous (file-required) path would
    // throw "cannot locate task file"; the gh-issue branch must NOT.
    const fake = new FakeRunner();
    const r = await finalizeTask({
      taskId: 'gh-issue-612',
      workDir: tmp,
      worktreePath: tmp,
      // Use an inline spec mirroring what fetchGhIssueAsTaskSpec produces.
      task: {
        id: 'gh-issue-612',
        title: 'demo issue',
        status: 'To Do',
        acceptanceCriteria: ['a'],
        acceptanceCriteriaChecked: [false],
        description: 'body',
        rawBody: 'body',
        filePath: '<gh-issue:612>',
      },
      developerReturn: dev,
      verdict: approved(),
      iterations: 1,
      runner: fake.toRunner(),
      skipCommit: true,
      sourceKind: 'gh-issue',
    });

    expect(r.skipped).toBe(false);
    // No backlog file should have been created or moved.
    expect(existsSync(join(tmp, 'backlog', 'tasks', 'gh-issue-612 - demo-issue.md'))).toBe(false);
    expect(existsSync(join(tmp, 'backlog', 'completed', 'gh-issue-612 - demo-issue.md'))).toBe(
      false,
    );
    // finalSummary is still rendered (orchestrator needs it for PR body).
    expect(r.finalSummary).toContain('## Summary');
    expect(r.finalSummary).toContain('shipped X');
  });

  it('AISDLC-393: gh-issue source skips chore commit when no attestation was signed', async () => {
    // Without an attestation envelope to stage AND no backlog file to add,
    // there's nothing to commit on the gh-issue path. The runner should
    // never be invoked with `git add` / `git commit` in that case.
    const fake = new FakeRunner();
    const r = await finalizeTask({
      taskId: 'gh-issue-7',
      workDir: tmp,
      worktreePath: tmp,
      task: {
        id: 'gh-issue-7',
        title: 't',
        status: 'To Do',
        acceptanceCriteria: ['a'],
        acceptanceCriteriaChecked: [false],
        description: '',
        rawBody: '',
        filePath: '<gh-issue:7>',
      },
      developerReturn: dev,
      verdict: approved(),
      iterations: 1,
      runner: fake.toRunner(),
      // skipCommit: false (default-ish) — to verify the no-op decision lives
      // inside the gh-issue branch, not in skipCommit.
      sourceKind: 'gh-issue',
    });

    expect(r.choreCommitSha).toBeNull();
    const gitCalls = fake.calls.filter((c) => c.command === 'git');
    expect(gitCalls.find((c) => c.args[0] === 'add')).toBeUndefined();
    expect(gitCalls.find((c) => c.args[0] === 'commit')).toBeUndefined();
  });

  it('AC #4: regression — Codex workflow does not create duplicate backlog entries', async () => {
    // AISDLC-201 root cause: the Codex workflow copied the file to
    // backlog/completed/ WITHOUT removing it from backlog/tasks/. This left
    // the task visible in both locations. completeTaskAtomically throws a
    // DuplicateTaskFileError when a duplicate already exists, ensuring the
    // invariant is detectable before push.
    writeTaskFile(tmp, { id: 'AISDLC-6', title: 'six', status: 'In Progress' });
    // Manually create a stale completed/ copy (simulating the AISDLC-201 bug).
    const completedDir = join(tmp, 'backlog', 'completed');
    mkdirSync(completedDir, { recursive: true });
    writeFileSync(
      join(completedDir, 'aisdlc-6 - six.md'),
      '---\nid: AISDLC-6\ntitle: six\nstatus: Done\n---\n',
    );
    // When both copies exist, completeTaskAtomically should throw — finalizeTask
    // surfaces this as a rejected promise so the pipeline can abort cleanly.
    await expect(
      finalizeTask({
        taskId: 'AISDLC-6',
        workDir: tmp,
        worktreePath: tmp,
        task,
        developerReturn: dev,
        verdict: approved(),
        iterations: 1,
        skipCommit: true,
        useAtomicCompletion: true,
      }),
    ).rejects.toThrow(/DUPLICATE DETECTED|cli-task-complete/);
  });
});

describe('Step 10 - machine verification summaries (AISDLC-1086)', () => {
  it('writes the four bullets with the machine summaries', () => {
    const { finalSummary } = buildFinalSummary({
      taskId: 'AISDLC-9',
      workDir: tmp,
      worktreePath: tmp,
      task,
      developerReturn: {
        ...dev,
        verificationSummaries: { test: 'passed (12 passed)', build: 'failed' },
      },
      verdict: approved(),
      iterations: 1,
    });
    expect(finalSummary).toContain('- `pnpm test` — passed (12 passed)\n');
    expect(finalSummary).toContain('- `pnpm build` — failed\n');
    expect(finalSummary).toContain('- `pnpm lint` — passed\n');
    expect(finalSummary).toContain('- `pnpm format:check` — passed\n');
  });
});
