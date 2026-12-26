/**
 * AISDLC-1653 — hermetic: a local bare repo is `origin`; `gh` is injected.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appendDecisionEvent } from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import {
  DECISIONS_SYNC_BRANCH,
  defaultRunner,
  pendingDecisionSync,
  persistDecisionLog,
  type GitRunner,
} from '../decisions/remote-persist.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { persistBoardDecisionLog, retryDecisionSync } from './decision-sync.js';
import { tickLogPath } from './tick-log.js';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();

let root: string;
let parent: string;
let boardDir: string;
let createStatus = 0;
let pushes = 0;
let saved: string | undefined;

const runner: GitRunner = (cmd, args, opts) => {
  if (cmd === 'gh') {
    if (args[1] === 'create') {
      return { status: createStatus, stdout: 'https://example.invalid/pull/1\n', stderr: 'boom' };
    }
    return { status: 0, stdout: '', stderr: '' };
  }
  if (args[0] === 'push') pushes++;
  return defaultRunner(cmd, args, opts);
};

const notes = (): string[] =>
  existsSync(tickLogPath(boardDir))
    ? readFileSync(tickLogPath(boardDir), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => (JSON.parse(l) as { event: string; msg: string }).msg)
    : [];

function addDec(id: string, summary = `s ${id}`): void {
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      by: 'test-author',
      decisionId: id,
      source: 'ad-hoc',
      scope: 't',
      summary,
      reversible: true,
      options: [{ id: 'a', description: 'a' }],
    }),
    { workDir: parent },
  );
}

beforeEach(() => {
  saved = process.env.AI_SDLC_UNTRUSTED_RUN;
  delete process.env.AI_SDLC_UNTRUSTED_RUN;
  vi.stubEnv('AI_SDLC_INTERNAL_RUN', '1');
  createStatus = 0;
  pushes = 0;
  root = mkdtempSync(join(tmpdir(), 'decision-sync-'));
  const origin = join(root, 'origin.git');
  parent = join(root, 'parent');
  boardDir = join(root, 'board');
  mkdirSync(parent);
  git(root, 'init', '--bare', '-b', 'main', origin);
  git(parent, 'init', '-b', 'main');
  git(parent, 'config', 'user.name', 't');
  git(parent, 'config', 'user.email', 't@example.invalid');
  git(parent, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(parent, 'README.md'), 'x\n');
  git(parent, 'add', 'README.md');
  git(parent, 'commit', '-m', 'init');
  git(parent, 'remote', 'add', 'origin', origin);
  git(parent, 'push', '-u', 'origin', 'main');
});

afterEach(() => {
  vi.unstubAllEnvs();
  if (saved !== undefined) process.env.AI_SDLC_UNTRUSTED_RUN = saved;
  removeFixtureDir(root);
});

describe('persistBoardDecisionLog', () => {
  it('writes one upkeep line with the reason when the sync does not push', () => {
    persistBoardDecisionLog({
      workDir: parent,
      boardDir,
      persist: ({ warn }) => {
        warn?.('could not fetch');
        return { persisted: false, reason: 'fetch failed' };
      },
    });
    expect(notes()).toEqual(['[decision-sync] not pushed: fetch failed; could not fetch']);
  });

  it('writes one line when the push has no pull request and none is open', () => {
    createStatus = 1;
    addDec('DEC-0001');
    const r = persistBoardDecisionLog({ workDir: parent, boardDir, runner });
    expect(r.persisted).toBe(true);
    expect(notes()).toEqual([
      '[decision-sync] pushed without a pull request: gh pr create failed (exit 1: boom)',
    ]);
  });

  it('writes nothing when the pull request opens', () => {
    addDec('DEC-0001');
    persistBoardDecisionLog({ workDir: parent, boardDir, runner });
    expect(notes()).toEqual([]);
  });
});

describe('retryDecisionSync', () => {
  const persist = vi.fn(() => ({ persisted: true, commit: 'c', prUrl: 'u' }));
  beforeEach(() => persist.mockClear());

  it('runs the sync once when a local event file is not pushed', () => {
    addDec('DEC-0001');
    retryDecisionSync({ workDir: parent, boardDir, persist });
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('does not run it with nothing pending', () => {
    retryDecisionSync({ workDir: parent, boardDir, persist });
    expect(persist).not.toHaveBeenCalled();
  });

  it('runs it for a pushed branch with no open pull request, but not while one is open', () => {
    createStatus = 1;
    addDec('DEC-0001');
    persistDecisionLog({ workDir: parent, runner, warn: () => {} });
    retryDecisionSync({ workDir: parent, boardDir, persist });
    expect(persist).toHaveBeenCalledTimes(1);
    retryDecisionSync({
      workDir: parent,
      boardDir,
      persist,
      openBranches: new Set([DECISIONS_SYNC_BRANCH]),
    });
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('leaves a pushed branch alone inside the gap', () => {
    addDec('DEC-0001');
    persistDecisionLog({ workDir: parent, runner, warn: () => {} });
    expect(pendingDecisionSync({ workDir: parent, runner })).toBeUndefined();
  });

  it('does not force-push again when nothing changed', () => {
    addDec('DEC-0001', 'non-ascii é — summary');
    addDec('DEC-0002');
    persistDecisionLog({ workDir: parent, runner, warn: () => {} });
    const again = persistDecisionLog({ workDir: parent, runner, warn: () => {} });
    expect(again.persisted).toBe(true);
    expect(pushes).toBe(1);
  });

  it('records a retry that throws', () => {
    addDec('DEC-0001');
    retryDecisionSync({
      workDir: parent,
      boardDir,
      persist: () => {
        throw new Error('kaput');
      },
    });
    expect(notes()).toEqual(['[decision-sync] retry failed: kaput']);
  });
});
