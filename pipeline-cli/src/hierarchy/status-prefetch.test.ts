import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { buildIdOf, buildIdOfAsync } from './code-build.js';
import { writeRoster } from './roster.js';
import { prefetchStatusReads } from './status-prefetch.js';
import { listWindows, paneTail, windowLive } from './tmux.js';
import type { HierarchyDeps, RosterEntry } from './types.js';

let tmp: string | undefined;
afterEach(() => {
  if (tmp) removeFixtureDir(tmp);
});

const entry: RosterEntry = {
  role: 'executor',
  project: 'ai-sdlc',
  name: 'ai-sdlc-executor-aisdlc-1',
  tmuxSession: 'ai-sdlc-executor-aisdlc-1',
  tmuxWindow: 'ai-sdlc-executor-aisdlc-1',
  paneId: '%1',
  pid: 1,
  model: 'sonnet',
  permissionMode: 'default',
  startedAt: '2026-12-26T10:00:00.000Z',
  status: 'running',
  taskId: 'AISDLC-1',
};

describe('prefetchStatusReads (AISDLC-1838)', () => {
  it('hashes the build to the same id as the blocking read', async () => {
    tmp = mkdtempSync(path.join(tmpdir(), 'status-prefetch-'));
    for (let i = 0; i < 70; i++)
      writeFileSync(path.join(tmp, `m${i}.js`), `export const x = ${i};`);
    expect(await buildIdOfAsync(tmp)).toBe(buildIdOf(tmp));
    expect(await buildIdOfAsync(path.join(tmp, 'absent'))).toBeUndefined();
  });

  it('starts every tmux read before any finishes and answers from the results', async () => {
    tmp = mkdtempSync(path.join(tmpdir(), 'status-prefetch-'));
    const board = path.join(tmp, 'dispatch');
    writeRoster(board, { schemaVersion: 'v1', sessions: [entry] });
    const started: string[] = [];
    const release: (() => void)[] = [];
    const direct: string[] = [];
    const deps = {
      boardDir: board,
      run: (file: string) => {
        direct.push(file);
        return { status: 1, stdout: '', stderr: '' };
      },
    } as unknown as HierarchyDeps;

    const pending = prefetchStatusReads(
      deps,
      (_file, args) => {
        started.push(args[0]!);
        return new Promise((resolve) => {
          release.push(() => resolve({ status: 0, stdout: `${entry.tmuxWindow}\n`, stderr: '' }));
        });
      },
      async () => 'abc',
    );
    expect(new Set(started)).toEqual(
      new Set([
        'list-windows',
        'display-message',
        'capture-pane',
        'has-session',
        'show-environment',
      ]),
    );
    release.forEach((r) => r());
    const ready = await pending;
    const { run } = ready;
    expect(ready.buildId?.()).toBe('abc');

    expect(listWindows(run, entry.tmuxSession)).toEqual([entry.tmuxWindow]);
    expect(windowLive(run, entry.tmuxSession, entry.tmuxWindow)).toBe(true);
    expect(paneTail(run, entry.tmuxSession, entry.tmuxWindow)).toBe(`${entry.tmuxWindow}\n`);
    expect(direct).toEqual([]);
    // A command that was not prefetched goes to the sync runner.
    expect(listWindows(run, 'other')).toEqual([]);
    expect(direct).toEqual(['tmux']);
  });
});
