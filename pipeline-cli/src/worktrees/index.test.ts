import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { listWorktrees, worktreeDiffSummary, worktreeFileDiff, type GitRun } from './index.js';

const sh = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    },
  });

let tmp: string;
let root: string;
let wt: string;
let other: string;
let oldPath: string | undefined;

beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'wt-read-'));
  root = path.join(tmp, 'repo');
  mkdirSync(root);
  sh(root, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(root, 'a.txt'), 'one\n');
  sh(root, 'add', '.');
  sh(root, 'commit', '-q', '-m', 'init');
  wt = path.join(tmp, 'wt-a');
  other = path.join(tmp, 'wt-b');
  sh(root, 'worktree', 'add', '-q', '-b', 'ai-sdlc/aisdlc-1557-x', wt);
  sh(root, 'worktree', 'add', '-q', '-b', 'feat/other', other);
  writeFileSync(path.join(wt, 'a.txt'), 'one\ntwo\n');
  writeFileSync(path.join(wt, 'b.bin'), Buffer.from([0, 1, 2, 0, 255]));
  writeFileSync(path.join(wt, 'big.txt'), 'x'.repeat(5000) + '\n');
  for (let i = 0; i < 5; i++) writeFileSync(path.join(wt, `f${i}.txt`), `${i}\n`);
  sh(wt, 'add', '.');
  sh(wt, 'commit', '-q', '-m', 'work');
  // a landing record the scheduler keeps
  const landing = path.join(root, '.ai-sdlc', 'dispatch', 'landing');
  mkdirSync(landing, { recursive: true });
  writeFileSync(
    path.join(landing, '42.json'),
    JSON.stringify({
      pr: 42,
      kind: 'backlog',
      headBranch: 'ai-sdlc/aisdlc-1557-x',
      owner: 'o',
      state: {},
      action: 'none',
    }),
  );
  // a fake gh that records any call
  const bin = path.join(tmp, 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\ntouch "${path.join(tmp, 'gh-called')}"\n`, {
    mode: 0o755,
  });
  oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${process.env.PATH}`;
});

afterAll(() => {
  process.env.PATH = oldPath;
  rmSync(tmp, { recursive: true, force: true });
});

describe('listWorktrees', () => {
  it('lists main and two linked worktrees with branch, task id and PR', () => {
    const page = listWorktrees(root);
    expect(page.total).toBe(3);
    const a = page.items.find((w) => w.branch === 'ai-sdlc/aisdlc-1557-x')!;
    expect(a.taskId).toBe('AISDLC-1557');
    expect(a.pr?.number).toBe(42);
    expect(a.main).toBe(false);
    expect(page.items.find((w) => w.main)?.branch).toBe('main');
    expect(page.items.find((w) => w.branch === 'feat/other')?.pr).toBeNull();
  });

  it('pages and clamps the limit', () => {
    const p = listWorktrees(root, { limit: 2 });
    expect(p.items).toHaveLength(2);
    expect(p.cursor).toBe('2');
    expect(listWorktrees(root, { limit: 2, cursor: '2' }).items).toHaveLength(1);
  });

  it('returns nothing for a directory that is not a repository root', () => {
    expect(listWorktrees(tmp).total).toBe(0);
  });
});

describe('diff calls', () => {
  const entry = (): string =>
    listWorktrees(root).items.find((w) => w.branch === 'ai-sdlc/aisdlc-1557-x')!.path;

  it('summarises files against the merge base', () => {
    const s = worktreeDiffSummary(root, entry());
    if (!s.ok) throw new Error('refused');
    expect(s.totalFiles).toBe(8);
    expect(s.omitted).toBe(0);
    expect(s.files.find((f) => f.path === 'a.txt')).toEqual({
      path: 'a.txt',
      binary: false,
      added: 1,
      removed: 0,
    });
    expect(s.files.find((f) => f.path === 'b.bin')).toEqual({ path: 'b.bin', binary: true });
  });

  it('reports the limit and the count left out above the file limit', () => {
    const s = worktreeDiffSummary(root, entry(), { maxFiles: 4 });
    if (!s.ok) throw new Error('refused');
    expect(s.files).toHaveLength(4);
    expect(s.maxFiles).toBe(4);
    expect(s.omitted).toBe(4);
  });

  it('cuts a file diff above the byte bound and marks it', () => {
    const d = worktreeFileDiff(root, entry(), 'big.txt', { maxBytes: 300 });
    if (!d.ok) throw new Error('refused');
    expect(d.truncated).toBe(true);
    expect(Buffer.byteLength(d.diff)).toBeLessThanOrEqual(300);
    const full = worktreeFileDiff(root, entry(), 'a.txt');
    if (!full.ok) throw new Error('refused');
    expect(full.truncated).toBe(false);
    expect(full.diff).toContain('+two');
  });

  it('returns a marker, not bytes, for a binary file', () => {
    const d = worktreeFileDiff(root, entry(), 'b.bin');
    expect(d).toMatchObject({ ok: true, binary: true, diff: '' });
  });

  it('refuses unsafe file paths', () => {
    for (const f of ['../x', '/etc/passwd', '--output=x', '', 'a\0b']) {
      expect(worktreeFileDiff(root, entry(), f)).toEqual({ ok: false, reason: 'bad-file-path' });
    }
  });

  it('refuses a path outside the registered worktrees and starts no git process', () => {
    let calls = 0;
    const git: GitRun = () => {
      calls++;
      return { status: 0, stdout: Buffer.alloc(0) };
    };
    const outside = path.join(tmp, 'elsewhere');
    mkdirSync(outside, { recursive: true });
    for (const p of [outside, '/', path.join(entry(), '..'), `${entry()}\0`]) {
      expect(worktreeDiffSummary(root, p, { git })).toEqual({
        ok: false,
        reason: 'not-a-registered-worktree',
      });
      expect(worktreeFileDiff(root, p, 'a.txt', { git })).toEqual({
        ok: false,
        reason: 'not-a-registered-worktree',
      });
    }
    expect(calls).toBe(0);
  });

  it('reports no-base and git failure', () => {
    const none: GitRun = () => ({ status: 1, stdout: Buffer.alloc(0) });
    expect(worktreeDiffSummary(root, entry(), { git: none })).toEqual({
      ok: false,
      reason: 'no-base',
    });
    const sha = 'a'.repeat(40);
    const failing: GitRun = (args) =>
      args[0] === 'merge-base'
        ? { status: 0, stdout: Buffer.from(sha) }
        : { status: 1, stdout: Buffer.alloc(0) };
    expect(worktreeDiffSummary(root, entry(), { git: failing })).toEqual({
      ok: false,
      reason: 'git-failed',
    });
    expect(worktreeFileDiff(root, entry(), 'a.txt', { git: failing })).toEqual({
      ok: false,
      reason: 'git-failed',
    });
    expect(worktreeFileDiff(root, entry(), 'a.txt', { git: none })).toEqual({
      ok: false,
      reason: 'no-base',
    });
  });
});

describe('read-only', () => {
  it('starts no gh process and changes no file', () => {
    const wtPath = listWorktrees(root).items.find((w) => w.branch === 'feat/other')!.path;
    const aPath = listWorktrees(root).items.find((w) => w.taskId === 'AISDLC-1557')!.path;
    const snap = (): string =>
      [root, aPath, wtPath]
        .map((d) => sh(d, 'status', '--porcelain=v2', '--untracked-files=all'))
        .join('|');
    const before = snap();
    listWorktrees(root);
    worktreeDiffSummary(root, aPath);
    worktreeFileDiff(root, aPath, 'a.txt');
    worktreeFileDiff(root, aPath, 'b.bin');
    expect(snap()).toBe(before);
    expect(existsSync(path.join(tmp, 'gh-called'))).toBe(false);
    expect(readFileSync(path.join(aPath, 'a.txt'), 'utf8')).toBe('one\ntwo\n');
  });
});
