// AISDLC-1718: `handoff write --resume-file` records the RESUME HERE text, so no session edits the file.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeGitEnv } from '../__test-helpers/git-env.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runHierarchyCli } from '../cli/hierarchy.js';
import { HANDOFF_BEGIN, writeHandoff } from './handoff.js';
import { resumeBlocks } from './handoff-proof.js';

let tmp: string;
let main: string;
let worktree: string;
let boardDir: string;
let file: string;
let out: string[];

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: makeGitEnv(), stdio: 'ignore' });
const past = () => new Date(Date.now() - 60_000);
const cli = (args: string[], stdin?: string, now: () => Date = () => new Date()) =>
  runHierarchyCli(
    ['handoff', ...args],
    { registryDir: path.join(tmp, 'registry'), now, log: (l) => void out.push(l) },
    { readStdin: () => stdin ?? '' },
  );
const write = (role: string, name: string, ...rest: string[]) => [
  'write',
  '--role',
  role,
  '--name',
  name,
  ...rest,
];

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'handoff-resume-')));
  main = path.join(tmp, 'main');
  worktree = path.join(main, '.worktrees', 'aisdlc-1');
  boardDir = path.join(main, '.ai-sdlc', 'dispatch');
  file = path.join(boardDir, 'handoff', 'e1.md');
  out = [];
  mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(main, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(main, 'worktree', 'add', '-q', '-b', 'ai-sdlc/aisdlc-1', worktree);
  mkdirSync(boardDir, { recursive: true });
  vi.spyOn(process, 'cwd').mockReturnValue(worktree);
});
afterEach(() => {
  vi.restoreAllMocks();
  removeFixtureDir(tmp);
});

describe('handoff write --resume-file from a task worktree', () => {
  it('writes the main checkout handoff file and the rotation proof accepts it (AC-1, AC-3)', async () => {
    expect(await cli(write('executor', 'e1', '--resume-file', '-'), 'old step', past)).toBe(0);
    expect(await cli(['mark', '--role', 'executor', '--name', 'e1'], undefined, past)).toBe(0);
    const { since } = JSON.parse(out.at(-1)!);
    // the module's later write without text keeps the block: still unproven
    expect(await cli(write('executor', 'e1'))).toBe(0);
    const verify = ['verify', '--role', 'executor', '--name', 'e1', '--since', since];
    expect(await cli(verify)).toBe(1);

    expect(await cli(write('executor', 'e1', '--resume-file', '-'), 'AISDLC-1, step 5\n')).toBe(0);
    expect(resumeBlocks(readFileSync(file, 'utf-8'))).toEqual(['## RESUME HERE\nAISDLC-1, step 5']);
    expect(existsSync(path.join(worktree, '.ai-sdlc', 'dispatch'))).toBe(false);
    expect(await cli(verify)).toBe(0);
  });

  it('reads the text from a file relative to the working directory', async () => {
    writeFileSync(path.join(worktree, 'resume.txt'), '## RESUME HERE\nfrom a file\n');
    expect(await cli(write('executor', 'e1', '--resume-file', 'resume.txt'))).toBe(0);
    expect(resumeBlocks(readFileSync(file, 'utf-8'))).toEqual(['## RESUME HERE\nfrom a file']);
  });

  it('refuses an empty text, a missing file and a bare flag without writing', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(await cli(write('executor', 'e1', '--resume-file', '-'), ' \n')).toBe(2);
    expect(await cli(write('executor', 'e1', '--resume-file', 'absent.txt'))).toBe(2);
    expect(await cli(write('executor', 'e1', '--resume-file'))).toBe(2);
    expect(err).toHaveBeenCalledTimes(3);
    expect(existsSync(file)).toBe(false);
  });
});

describe('the RESUME block replacement', () => {
  const opts = () => ({ role: 'executor' as const, name: 'e1', boardDir });

  it('leaves one section, keeps other prose, and contains headings and markers in the text', () => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      '## RESUME HERE\nfirst\n\n## Notes\nkept\n\n## RESUME HERE\nsecond\n',
      'utf-8',
    );
    const { content } = writeHandoff({
      ...opts(),
      resume: `now\n## Waiting\non CI ${HANDOFF_BEGIN}`,
    });
    expect(resumeBlocks(content)).toEqual(['## RESUME HERE\nnow\n### Waiting\non CI']);
    expect(content).toContain('## Notes\nkept');
    expect(content).not.toMatch(/first|second/);
    expect(content.split(HANDOFF_BEGIN)).toHaveLength(2);
  });

  it('moves the planner block it replaces to the archive', () => {
    const planner = { role: 'planner' as const, boardDir };
    writeHandoff({ ...planner, resume: 'first rulings' });
    const r = writeHandoff({ ...planner, resume: 'second rulings' });
    expect(resumeBlocks(r.content)).toEqual(['## RESUME HERE\nsecond rulings']);
    expect(readFileSync(r.archiveFile!, 'utf-8')).toContain('first rulings');
  });
});
