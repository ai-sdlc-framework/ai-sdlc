import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  COAUTHOR_TRAILER,
  buildCommitMessage,
  completionSubject,
  loadCommitSettings,
} from './commit-message.js';
import { buildDeveloperPrompt } from './05-build-dev-prompt.js';
import { finalizeTask } from './10-finalize.js';
import { siblingPrs } from './12-sibling-prs.js';
import { FakeRunner, ok } from '../__test-helpers/fake-runner.js';
import { cleanupTmpProject, makeTmpProject, writeTaskFile } from '../__test-helpers/make-task.js';
import type { AggregatedVerdict, DeveloperReturn, TaskSpec } from '../types.js';

let tmp: string;
beforeEach(() => {
  tmp = makeTmpProject();
  execFileSync('git', ['init', '-q'], { cwd: tmp });
});
afterEach(() => cleanupTmpProject(tmp));

function configure(governance: string): void {
  mkdirSync(join(tmp, '.ai-sdlc'), { recursive: true });
  writeFileSync(
    join(tmp, '.ai-sdlc', 'agent-role.yaml'),
    `spec:\n  governance:\n${governance}`,
    'utf8',
  );
}

const task: TaskSpec = {
  id: 'AISDLC-1',
  title: 'demo',
  status: 'In Progress',
  acceptanceCriteria: ['a'],
  acceptanceCriteriaChecked: [false],
  description: '',
  rawBody: '',
  filePath: '',
};

const dev: DeveloperReturn = {
  summary: 's',
  filesChanged: ['a.ts'],
  filesChangedExternal: [{ repo: '/sib', files: ['f'] }],
  commitSha: 'abc',
  verifications: { build: 'passed', test: 'passed', lint: 'passed', format: 'passed' },
  acceptanceCriteriaMet: [1],
};

const verdict: AggregatedVerdict = {
  approved: true,
  decision: 'APPROVED',
  counts: { critical: 0, major: 0, minor: 0, suggestion: 0 },
  harnessNote: '',
  summary: '',
  verdicts: [],
};

const prompt = () =>
  buildDeveloperPrompt({ taskId: 'AISDLC-1', task, branch: 'b', worktreePath: tmp });

const finalizeCommit = async (sourceKind?: 'gh-issue'): Promise<string | undefined> => {
  const fake = new FakeRunner().on(/^git (add|commit)/, ok()).on(/rev-parse/, ok('1234567\n'));
  // The gh-issue path only commits when review records exist.
  mkdirSync(join(tmp, '.ai-sdlc', 'reviews'), { recursive: true });
  await finalizeTask({
    taskId: 'AISDLC-1',
    workDir: tmp,
    worktreePath: tmp,
    task,
    developerReturn: dev,
    verdict,
    iterations: 1,
    runner: fake.toRunner(),
    ...(sourceKind ? { sourceKind } : {}),
  });
  return fake.calls.find((c) => c.args[0] === 'commit')?.args[2];
};

const siblingCommit = async (): Promise<string | undefined> => {
  const fake = new FakeRunner().on(/status --porcelain/, ok(' M f\n')).on(/.*/, ok('owner/repo\n'));
  await siblingPrs({
    taskId: 'AISDLC-1',
    workDir: tmp,
    task,
    developerReturn: dev,
    mainPrUrl: 'https://x/1',
    runner: fake.toRunner(),
  });
  return fake.calls.find((c) => c.args.includes('commit'))?.args.at(-1);
};

describe('commit settings (AISDLC-1732)', () => {
  it('defaults: a trailer naming no model and the usual completion subject', () => {
    const settings = loadCommitSettings(tmp);
    expect(completionSubject('AISDLC-1', settings)).toBe('chore: mark AISDLC-1 complete');
    expect(buildCommitMessage(settings, 'feat: x', 'body')).toBe(
      'feat: x\n\nbody\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
    );
  });

  it('keeps the defaults outside a git checkout and on unparseable config', () => {
    expect(loadCommitSettings('/nonexistent').attribution).toBe(true);
    configure('    commitAttribution: [unclosed\n');
    expect(loadCommitSettings(tmp).attribution).toBe(true);
  });

  it('reads the main checkout, never a worktree copy', () => {
    configure('    commitAttribution: false\n');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: tmp });
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'i', '--allow-empty');
    const wt = join(tmp, '.worktrees', 'w');
    git('worktree', 'add', '-q', '--detach', wt);
    mkdirSync(join(wt, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(wt, '.ai-sdlc', 'agent-role.yaml'),
      'spec:\n  governance:\n    commitAttribution: true\n',
    );
    expect(loadCommitSettings(wt).attribution).toBe(false);
  });

  it('refuses a template without {taskId} or that is not a string', () => {
    for (const bad of ["'chore: done'", '7']) {
      configure(`    completionCommitSubject: ${bad}\n`);
      expect(() => completionSubject('AISDLC-1', loadCommitSettings(tmp))).toThrow(
        /completionCommitSubject .* must contain \{taskId\}/,
      );
    }
  });

  it('rewrites CI-skip markers in the finished message', () => {
    configure("    completionCommitSubject: 'chore: {taskId} [skip ci]'\n");
    const settings = loadCommitSettings(tmp);
    const msg = buildCommitMessage(settings, completionSubject('T-1', settings), 'b [ci skip]');
    expect(msg).toContain('chore: T-1 (skip ci marker)');
    expect(msg).toContain('b (ci skip marker)');
  });
});

describe('the settings reach each step (AISDLC-1732)', () => {
  beforeEach(() => {
    writeTaskFile(tmp, { id: 'AISDLC-1', title: 'demo', status: 'In Progress' });
  });

  it('names no model by default', async () => {
    expect((await prompt()).prompt).toContain(COAUTHOR_TRAILER);
    expect(await finalizeCommit()).toContain(COAUTHOR_TRAILER);
    expect(await siblingCommit()).toContain(COAUTHOR_TRAILER);
  });

  it('commitAttribution: false leaves every trailer out', async () => {
    configure('    commitAttribution: false\n');
    const text = (await prompt()).prompt;
    expect(text).not.toContain('Co-Authored-By:');
    expect(text).toContain('Do not add a `Co-Authored-By` trailer');
    for (const msg of [await finalizeCommit(), await siblingCommit()]) {
      expect(msg).toBeDefined();
      expect(msg).not.toContain('Co-Authored-By');
    }
    expect(await finalizeCommit('gh-issue')).not.toContain('Co-Authored-By');
  });

  it('applies the completion subject template', async () => {
    configure("    completionCommitSubject: 'chore: mark task complete ({taskId})'\n");
    expect(await finalizeCommit()).toMatch(/^chore: mark task complete \(AISDLC-1\)\n/);
  });

  it('refuses a bad template before the task file moves', async () => {
    configure("    completionCommitSubject: 'chore: done'\n");
    await expect(finalizeCommit()).rejects.toThrow(/must contain \{taskId\}/);
    expect(existsSync(join(tmp, 'backlog', 'tasks', 'aisdlc-1 - demo.md'))).toBe(true);
  });
});
