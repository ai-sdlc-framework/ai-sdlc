import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveCatalogRoot, resolveWriteRoot } from './catalog-root.js';
import { appendDecisionEvent } from './event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { projectDecision } from './projection.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

let base: string;
let main: string;
let wt: string;

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'catalog-root-')));
  main = join(base, 'main');
  wt = join(base, 'wt');
  execFileSync('git', ['init', '-q', '-b', 'main', main]);
  git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'i');
  git(main, 'worktree', 'add', '-q', '-b', 'task', wt);
});
afterEach(() => removeFixtureDir(base));

describe('resolveCatalogRoot (AISDLC-825)', () => {
  it('maps a linked worktree to the main checkout', () => {
    expect(resolveCatalogRoot(wt)).toBe(main);
  });
  it('leaves the main checkout, a non-repo dir and a bare repo unchanged', () => {
    expect(resolveCatalogRoot(main)).toBe(main);
    expect(resolveCatalogRoot(base)).toBe(base);
    const bare = join(base, 'bare.git');
    execFileSync('git', ['init', '-q', '--bare', bare]);
    expect(resolveCatalogRoot(bare)).toBe(bare);
  });
  it('an event filed via the worktree root is readable from the main checkout', () => {
    const root = resolveCatalogRoot(wt);
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 'Pick',
        options: [
          { id: 'opt-a', description: 'A' },
          { id: 'opt-b', description: 'B' },
        ],
      }),
      { workDir: root },
    );
    expect(projectDecision('DEC-0001', { workDir: main })).toBeTruthy();
  });
});

describe('resolveWriteRoot (AISDLC-874)', () => {
  it('refuses from a Pattern-C parent with no active task', () => {
    mkdirSync(join(main, '.worktrees'));
    expect(() => resolveWriteRoot(main, {})).toThrow(/refusing to write/);
  });
  it('AC-3: refusal names --file as the sanctioned path', () => {
    mkdirSync(join(main, '.worktrees'));
    expect(() => resolveWriteRoot(main, {})).toThrow(/--file/);
  });
  it('accepts the parent when --file is set', () => {
    mkdirSync(join(main, '.worktrees'));
    expect(resolveWriteRoot(main, {}, { file: true })).toBe(main);
  });
  it('routes to the active task worktree from the parent', () => {
    mkdirSync(join(main, '.worktrees', 'aisdlc-9'), { recursive: true });
    expect(resolveWriteRoot(main, { AI_SDLC_ACTIVE_TASK_ID: 'AISDLC-9' })).toBe(
      join(main, '.worktrees', 'aisdlc-9'),
    );
  });
  it('refuses when the active task has no worktree', () => {
    mkdirSync(join(main, '.worktrees'));
    expect(() => resolveWriteRoot(main, { AI_SDLC_ACTIVE_TASK_ID: 'AISDLC-9' })).toThrow(
      /no worktree/,
    );
  });
  it('writes into a linked worktree itself, and leaves non-Pattern-C dirs unchanged', () => {
    expect(resolveWriteRoot(wt, {})).toBe(wt);
    expect(resolveWriteRoot(main, {})).toBe(main);
    expect(resolveWriteRoot(base, {})).toBe(base);
  });
});
