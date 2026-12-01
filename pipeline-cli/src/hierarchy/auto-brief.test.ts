import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  blockedOnlyLine,
  blockedOnlyPaths,
  readBlockedPaths,
  writeAutoBrief,
} from './auto-brief.js';

/** The blockedPaths entries of this repository's own agent-role.yaml. */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_BLOCKED = readBlockedPaths(REPO_ROOT);

const fm = (refs: string[], creates: string[] = []) =>
  `---\nid: AISDLC-5\nstatus: To Do\n` +
  (refs.length ? `references:\n${refs.map((r) => `  - ${r}\n`).join('')}` : '') +
  (creates.length ? `creates:\n${creates.map((r) => `  - ${r}\n`).join('')}` : '') +
  `---\nbody\n`;

describe('blockedOnlyPaths (AISDLC-1482)', () => {
  it("reads this repository's blockedPaths", () => {
    expect(REPO_BLOCKED).toContain('.ai-sdlc/reviews/**');
    expect(REPO_BLOCKED).toContain('scripts/verify-attestation.mjs');
  });

  it('returns every path when references and creates all match', () => {
    const raw = fm(
      ['.ai-sdlc/reviews/a/b/c.json', 'scripts/verify-attestation.mjs'],
      ['.ai-sdlc/reviews/new.json'],
    );
    expect(blockedOnlyPaths(raw, REPO_BLOCKED)).toEqual([
      '.ai-sdlc/reviews/a/b/c.json',
      'scripts/verify-attestation.mjs',
      '.ai-sdlc/reviews/new.json',
    ]);
  });

  it('is undefined with one allowed path, no references, or no blockedPaths', () => {
    expect(
      blockedOnlyPaths(fm(['scripts/verify-attestation.mjs', 'docs/x.md']), REPO_BLOCKED),
    ).toBeUndefined();
    expect(
      blockedOnlyPaths(fm(['scripts/verify-attestation.mjs'], ['docs/x.md']), REPO_BLOCKED),
    ).toBeUndefined();
    expect(blockedOnlyPaths(fm([]), REPO_BLOCKED)).toBeUndefined();
    expect(blockedOnlyPaths(fm(['scripts/verify-attestation.mjs']), [])).toBeUndefined();
    expect(blockedOnlyPaths('no frontmatter', REPO_BLOCKED)).toBeUndefined();
    expect(blockedOnlyPaths('---\n: [bad\n---\n', REPO_BLOCKED)).toBeUndefined();
  });

  it('matches globs like the hook: ** crosses directories, * stays in a segment', () => {
    expect(
      blockedOnlyPaths(fm(['.ai-sdlc/reviews/x/y/z.json']), ['.ai-sdlc/reviews/**']),
    ).toBeDefined();
    expect(blockedOnlyPaths(fm(['scripts/a.mjs']), ['scripts/*.mjs'])).toBeDefined();
    expect(blockedOnlyPaths(fm(['scripts/sub/a.mjs']), ['scripts/*.mjs'])).toBeUndefined();
    expect(blockedOnlyPaths(fm(['./Scripts/Verify-Attestation.mjs']), REPO_BLOCKED)).toBeDefined();
    expect(
      blockedOnlyPaths(fm(['scripts/verify-attestation.mjs.bak']), REPO_BLOCKED),
    ).toBeUndefined();
    // A command pattern never matches a file path.
    expect(blockedOnlyPaths(fm(['gh/pr/merge.ts']), ['gh pr merge*'])).toBeUndefined();
  });

  it('names the task, the paths and the next step', () => {
    const line = blockedOnlyLine('AISDLC-5', ['a', 'b']);
    expect(line).toContain('AISDLC-5');
    expect(line).toContain('a, b');
    expect(line).toContain('dispatchable: false');
    expect(line).toContain('route the change to the operator');
  });
});

describe('writeAutoBrief and blockedPaths (AISDLC-1482)', () => {
  let repo: string;
  let board: string;
  beforeEach(() => {
    repo = mkdtempSync(path.join(os.tmpdir(), 'auto-brief-'));
    board = path.join(repo, 'board');
    mkdirSync(path.join(repo, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      path.join(repo, '.ai-sdlc', 'agent-role.yaml'),
      readFileSync(path.join(REPO_ROOT, '.ai-sdlc', 'agent-role.yaml'), 'utf8'),
    );
  });
  afterEach(() => removeFixtureDir(repo));

  const task = (raw: string) => {
    const p = path.join(repo, 'task.md');
    writeFileSync(p, raw);
    return p;
  };

  it('writes no brief for an all-blocked task', () => {
    expect(writeAutoBrief(repo, task(fm(['.ai-sdlc/reviews/x.json'])), board)).toBeUndefined();
  });

  it('writes the brief for a mixed task or a task with no references', () => {
    expect(
      writeAutoBrief(repo, task(fm(['.ai-sdlc/reviews/x.json', 'docs/a.md'])), board),
    ).toBeDefined();
    removeFixtureDir(board);
    expect(writeAutoBrief(repo, task(fm([])), board)).toBeDefined();
  });

  it('reads no blockedPaths without an agent-role.yaml', () => {
    const empty = mkdtempSync(path.join(os.tmpdir(), 'auto-brief-none-'));
    try {
      expect(readBlockedPaths(empty)).toEqual([]);
    } finally {
      removeFixtureDir(empty);
    }
  });
});
