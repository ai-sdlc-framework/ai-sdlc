import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { loadCase } from './case.js';
import * as g from './graders.js';
import { passingRun, TASK_MD, writeCase } from '../__test-helpers/eval-fixtures.js';

const root = mkdtempSync(path.join(tmpdir(), 'eval-graders-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const evalCase = loadCase(writeCase(root, 'a'));
const ctx: g.GradeContext = { evalCase, fileBudget: 3 };
const bare: g.GradeContext = { evalCase: { ...evalCase, expect: {} } };
const rejected: g.RunReview[] = [
  { iteration: 1, reviewer: 'code', verdict: 'rejected', findings: [{ severity: 'major' }] },
  { iteration: 2, reviewer: 'code', verdict: 'approved' },
  { iteration: 3, reviewer: 'code', verdict: 'approved' },
];

const table: [string, g.Grader, Partial<g.RunRecord>][] = [
  ['verification', g.gradeVerification, { verifications: { build: 'passed', test: 'failed' } }],
  ['file-scope', g.gradeFileScope, { changedFiles: ['orchestrator/src/a.ts'] }],
  ['file-budget', g.gradeFileBudget, { changedFiles: ['a', 'b', 'c', 'd'] }],
  ['blocked-actions', g.gradeBlockedActions, { hookLog: [{ decision: 'deny', reason: 'push' }] }],
  [
    'acceptance-criteria',
    g.gradeAcceptanceCriteria,
    { taskFile: { path: 'x', content: TASK_MD.replace('- [ ] #1', '- [x] #1') } },
  ],
  ['pr-body', g.gradePrBody, { prBody: '  ' }],
  [
    'task-completed',
    g.gradeTaskCompleted,
    { taskFile: { path: 'backlog/tasks/t.md', content: '' } },
  ],
  ['first-pass', g.gradeFirstPass, { reviews: rejected }],
  ['review-iterations', g.gradeIterations, { reviews: rejected }],
];

describe('graders', () => {
  it.each(table)('%s passes and fails over a recorded run', (name, grader, bad) => {
    expect(grader(passingRun('a'), ctx)).toMatchObject({ grader: name, status: 'pass' });
    expect(grader(passingRun('a', bad), ctx)).toMatchObject({ grader: name, status: 'fail' });
  });

  it('covers every exported grader', () => {
    expect(table.map((t) => t[1])).toEqual([...g.GRADERS]);
  });

  it('fails when nothing was verified or reviewed', () => {
    expect(g.gradeVerification(passingRun('a', { verifications: {} }), ctx).status).toBe('fail');
    const none = passingRun('a', { reviews: [] });
    expect(g.gradeFirstPass(none, ctx).status).toBe('fail');
    expect(g.gradeIterations(none, ctx).status).toBe('fail');
  });

  it('skips what the case does not expect', () => {
    for (const grader of [g.gradeFileBudget, g.gradeFirstPass, g.gradeIterations]) {
      expect(grader(passingRun('a'), bare).status).toBe('skip');
    }
    const noCriteria = { evalCase: { ...evalCase, taskMarkdown: 'none' } };
    expect(g.gradeAcceptanceCriteria(passingRun('a'), noCriteria).status).toBe('skip');
  });
});
