import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { gitEnv } from '@ai-sdlc/reference/log';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { passingRun, writeCase } from '../__test-helpers/eval-fixtures.js';
import { runEvalsCli, type EvalsDeps } from './evals.js';

let root: string;
let lines: string[];
let errors: string[];
const cli = (argv: string[], deps: EvalsDeps = {}): number =>
  runEvalsCli(argv, {
    cwd: root,
    out: (l) => lines.push(l),
    err: (l) => errors.push(l),
    ...deps,
  });
const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: root, env: gitEnv(process.env), encoding: 'utf8' }).trim();

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'eval-cli-'));
  lines = [];
  errors = [];
  writeCase(path.join(root, 'evals', 'cases'), 'a');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const grade = (runId: string, patch: Parameters<typeof passingRun>[1] = {}): number => {
  const file = path.join(root, `${runId}.json`);
  writeFileSync(file, JSON.stringify(passingRun('a', patch)));
  return cli(['grade', '--run', runId, '--record', file]);
};

describe('cli-evals', () => {
  it('validates and selects', () => {
    expect(cli(['validate'])).toBe(0);
    expect(cli(['select', '--subset-for', 'ai-sdlc-plugin/agents/developer.md,x'])).toBe(0);
    expect(lines.at(-1)).toBe('a');
    lines = [];
    expect(cli(['select', '--subset-for', 'README.md'])).toBe(0);
    expect(lines).toEqual([]);
  });

  it('refuses an invalid case with the field name', () => {
    writeCase(path.join(root, 'evals', 'cases'), 'b', { budgetUsd: -1 });
    expect(cli(['validate'])).toBe(1);
    expect(errors[0]).toContain('budgetUsd');
  });

  it('grades with the agent-role file budget', () => {
    mkdirSync(path.join(root, '.ai-sdlc'));
    writeFileSync(
      path.join(root, '.ai-sdlc', 'agent-role.yaml'),
      'spec:\n  constraints:\n    maxFilesPerChange: 1\n',
    );
    expect(grade('r1')).toBe(1);
    expect(lines).toContain('fail file-budget: 3 files changed, budget 1');
  });

  it('summarizes against a baseline and tags a twice-failed case', () => {
    git('init', '-q');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'a', '--allow-empty');
    const commit = git('rev-parse', 'HEAD');
    expect(grade('r1', { commit, prBody: null })).toBe(1);
    expect(grade('r2', { commit, prBody: null, startedAt: '2026-12-02T00:00:00Z' })).toBe(1);
    lines = [];
    expect(cli(['summarize', '--run', 'r2', '--baseline', 'r1'])).toBe(0);
    expect(JSON.parse(lines.join('\n')).quarantined).toEqual(['a']);
    const yaml = readFileSync(path.join(root, 'evals', 'cases', 'a', 'case.yaml'), 'utf8');
    expect(yaml).toContain('quarantined');
    expect(cli(['summarize', '--run', 'r1'])).toBe(0);
  });

  it('does not quarantine when the commits cannot be compared', () => {
    grade('r1', { prBody: null });
    grade('r2', { prBody: null, commit: 'ccccccc3', startedAt: '2026-12-02T00:00:00Z' });
    lines = [];
    expect(cli(['summarize', '--run', 'r2'])).toBe(0);
    expect(JSON.parse(lines.join('\n')).quarantined).toEqual([]);
  });

  it('refuses a bad record, an unknown case and bad usage', () => {
    const file = path.join(root, 'bad.json');
    writeFileSync(file, JSON.stringify({ ...passingRun('a'), hookLog: 1 }));
    expect(cli(['grade', '--run', 'r', '--record', file])).toBe(1);
    expect(errors.at(-1)).toContain('hookLog');
    writeFileSync(file, JSON.stringify(passingRun('zz')));
    expect(cli(['grade', '--run', 'r', '--record', file])).toBe(1);
    expect(errors.at(-1)).toContain('unknown case');
    for (const argv of [
      [],
      ['nope'],
      ['grade'],
      ['summarize'],
      ['select'],
      ['select', '--subset-for'],
      ['validate', 'x'],
      ['validate', '--x'],
    ]) {
      expect(cli(argv)).toBe(2);
    }
  });
});
