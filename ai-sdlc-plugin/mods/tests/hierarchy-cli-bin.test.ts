// AISDLC-1709: the dispatch module runs the recorded CLI from its first call, before any tick. Real `node`
// runs in a working directory that has no `pipeline-cli/`, as in an adopter repository.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isPlannerSender, newDispatchState, refreshPane } from '../../hooks/hierarchy/dispatch.ts';
import type { DispatchPorts } from '../../hooks/hierarchy/dispatch.ts';

const STATUS = {
  rows: [{ entry: { role: 'planner', name: 'boss' }, state: 'idle' }],
  board: { queued: 7 },
};

describe('bins run from cli-bin.json before any tick (AISDLC-1709)', () => {
  let root: string;
  let boardDir: string;
  const ran: string[] = [];

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'cli-bin-'));
    boardDir = path.join(root, '.ai-sdlc', 'dispatch');
    const binDir = path.join(root, 'plugin-cache', 'bin');
    mkdirSync(path.join(boardDir, 'handoff'), { recursive: true });
    mkdirSync(binDir, { recursive: true });
    writeFileSync(
      path.join(binDir, 'cli-hierarchy.mjs'),
      `process.stdout.write(${JSON.stringify(JSON.stringify(STATUS))})`,
    );
    writeFileSync(path.join(boardDir, 'handoff', 'cli-bin.json'), JSON.stringify({ binDir }));
    ran.length = 0;
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const ports = (): DispatchPorts => {
    const kv = new Map<string, unknown>();
    return {
      storeGet: async (k) => kv.get(k),
      storeSet: async (k, v) => void kv.set(k, v),
      runCommand: async () => undefined,
      send: async () => undefined,
      submit: async () => undefined,
      uiOpen: async () => undefined,
      runProcess: async ({ command, args }) => {
        if (args[0] !== '-e') ran.push(args[0]!);
        try {
          const stdout = execFileSync(command, args, {
            cwd: root,
            encoding: 'utf8',
            stdio: 'pipe',
          });
          return { exitCode: 0, stdout };
        } catch (err) {
          const e = err as { status?: number; stderr?: string };
          return { exitCode: e.status ?? 1, stdout: '', stderr: e.stderr ?? '' };
        }
      },
    };
  };
  const recorded = () => path.join(root, 'plugin-cache', 'bin', 'cli-hierarchy.mjs');

  it('refreshPane', async () => {
    const status = await refreshPane(ports(), newDispatchState({ boardDir }));
    expect(ran).toEqual([recorded()]);
    expect(status).toEqual(STATUS);
  });

  it('isPlannerSender', async () => {
    expect(await isPlannerSender(ports(), newDispatchState({ boardDir }), 'boss')).toBe(true);
    expect(ran).toEqual([recorded()]);
  });
});
