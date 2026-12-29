import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadCase } from './case.js';
import type { RunRecord } from './graders.js';
import {
  earlierRuns,
  findQuarantined,
  gradeRun,
  readRun,
  summarize,
  writeResult,
  type EvalRun,
} from './results.js';
import { passingRun, writeCase } from '../__test-helpers/eval-fixtures.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'eval-results-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function record(runId: string, caseId: string, patch: Partial<RunRecord> = {}) {
  const evalCase = loadCase(writeCase(path.join(root, 'cases'), caseId));
  const result = gradeRun(runId, passingRun(caseId, patch), { evalCase });
  writeResult(path.join(root, 'results'), result);
  return result;
}
const run = (id: string): EvalRun => readRun(path.join(root, 'results'), id);
const failing = { prBody: null };

describe('summary', () => {
  it('reports the delta per case and in total for two runs', () => {
    record('base', 'a');
    record('base', 'b', failing);
    const later = { commit: 'bbbbbbb2', startedAt: '2026-12-02T00:00:00Z' };
    record('next', 'a', {
      ...later,
      ...failing,
      costUsd: 3,
      reviews: [
        { iteration: 1, reviewer: 'code', verdict: 'rejected' },
        { iteration: 2, reviewer: 'code', verdict: 'approved' },
      ],
    });
    record('next', 'b', later);
    record('next', 'c', later);
    const s = summarize(run('next'), run('base'), []);
    expect(s.cases.map((c) => [c.caseId, c.status, c.delta?.change])).toEqual([
      ['a', 'fail', 'regressed'],
      ['b', 'pass', 'fixed'],
      ['c', 'pass', 'new'],
    ]);
    expect(s.cases[0]!.delta).toMatchObject({ firstPassApproved: -1, iterations: 1, costUsd: 1 });
    expect(s.totals).toMatchObject({ cases: 3, passed: 2, failed: 1 });
    expect(s.delta).toEqual({
      cases: 2,
      passed: 0,
      firstPassApprovalRate: -0.5,
      meanIterations: 0.5,
      costPerCaseUsd: 0.5,
    });
  });

  it('has no delta without a baseline and nulls unknown measures', () => {
    record('one', 'a', { reviews: [], costUsd: undefined });
    const s = summarize(run('one'), null, []);
    expect(s.delta).toBeNull();
    expect(s.cases[0]!.delta).toBeNull();
    expect(s.totals).toMatchObject({ firstPassApprovalRate: null, costPerCaseUsd: null });
    expect(() => run('../x')).toThrow('invalid run id');
    expect(() => run('absent')).toThrow('no results');
  });
});

describe('quarantine', () => {
  const twoFailures = () => {
    record('r1', 'a', failing);
    record('r2', 'a', { ...failing, commit: 'bbbbbbb2', startedAt: '2026-12-02T00:00:00Z' });
    record('r0', 'a', { startedAt: '2026-11-01T00:00:00Z' });
    const current = run('r2');
    const history = earlierRuns(path.join(root, 'results'), current);
    expect(history.map((h) => h.runId)).toEqual(['r0', 'r1']);
    return { current, history };
  };

  it('quarantines and excludes with no agent-shaping change between', () => {
    const { current, history } = twoFailures();
    const q = findQuarantined(current, history, () => ['pipeline-cli/src/a.ts']);
    expect(q).toEqual(['a']);
    const s = summarize(current, run('r1'), q);
    expect(s.cases[0]).toMatchObject({ status: 'quarantined', delta: null });
    expect(s.quarantined).toEqual(['a']);
    expect(s.totals.cases).toBe(0);
    expect(s.delta!.cases).toBe(0);
  });

  it('does not quarantine with a change between, or when it cannot be read', () => {
    const { current, history } = twoFailures();
    expect(findQuarantined(current, history, () => ['CLAUDE.md'])).toEqual([]);
    expect(findQuarantined(current, history, () => null)).toEqual([]);
  });

  it('needs two consecutive failures', () => {
    const { current, history } = twoFailures();
    expect(findQuarantined(current, history.slice(0, 1), () => [])).toEqual([]);
    expect(findQuarantined(current, [], () => [])).toEqual([]);
  });
});
