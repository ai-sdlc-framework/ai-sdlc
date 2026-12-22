/** AISDLC-1684: judgment state lands in the folder the liveness alarm reads. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveJudgmentConfig } from '@ai-sdlc/reference';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { buildJudgmentContext, resolveJudgmentArtifactsDir } from './context.js';

let root: string;
let main: string;
let worktree: string;

const git = (...args: string[]) => execFileSync('git', args, { cwd: main, stdio: 'ignore' });
const stateFile = (base: string) => join(base, '_capabilities', 'state.json');

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'judgment-artifacts-')));
  main = join(root, 'main');
  worktree = join(root, 'worktree');
  mkdirSync(main);
  git('init', '-q');
  writeFileSync(join(main, 'a'), 'a');
  git('add', 'a');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'a');
  git('worktree', 'add', '-q', worktree);
  vi.stubEnv('ARTIFACTS_DIR', undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  removeFixtureDir(root);
});

describe('judgment artifacts directory', () => {
  it('records a worktree run under the main checkout', () => {
    const ctx = buildJudgmentContext({ workDir: worktree, config: resolveJudgmentConfig({}) });
    ctx.onCapabilityOutcome?.({ capabilityId: 'dor.stage-b', outcome: 'shadow' });
    expect(existsSync(stateFile(join(main, '.ai-sdlc', 'artifacts')))).toBe(true);
    expect(existsSync(join(worktree, '.ai-sdlc'))).toBe(false);
  });

  it('resolves the main checkout from the cwd, as the argument-less callers do', () => {
    vi.spyOn(process, 'cwd').mockReturnValue(worktree);
    expect(resolveJudgmentArtifactsDir()).toBe(join(main, '.ai-sdlc', 'artifacts'));
    vi.restoreAllMocks();
  });

  it('lets the explicit and environment values win', () => {
    vi.stubEnv('ARTIFACTS_DIR', '/from-env');
    expect(resolveJudgmentArtifactsDir({ workDir: worktree })).toBe('/from-env');
    expect(resolveJudgmentArtifactsDir({ workDir: worktree, artifactsDir: '/x' })).toBe('/x');
  });
});
