/** The reconciler's fork pass (AISDLC-1758). */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDispatchCli } from '../cli/dispatch.js';
import type { Runner } from '../runtime/exec.js';
import { createForkLander, landForkPrs } from './land-forks.js';
import { gatherFacts } from './reconcile.js';
import type { CommandRunner } from './types.js';

const HEAD = 'a'.repeat(40);
let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'land-forks-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const listed = JSON.stringify([
  { number: 7, headRefOid: HEAD, isDraft: false, isCrossRepository: true },
  { number: 8, isDraft: true, isCrossRepository: true },
]);
const gh: CommandRunner = (_cmd, args) =>
  args[0] === 'pr' && args[1] === 'list'
    ? { status: 0, stdout: listed, stderr: '' }
    : { status: 1, stdout: '', stderr: 'offline' };

describe('landForkPrs', () => {
  it('reports a PR waiting for approval to the planner once per head', async () => {
    const sent: string[] = [];
    const land = async () => ({ merged: false, awaitingApproval: true, reason: 'no approval' });
    const pass = (headSha: string) =>
      landForkPrs({
        boardDir: root,
        prs: [{ number: 7, headSha }],
        land,
        notifyPlanner: (t) => sent.push(t),
      });
    await pass(HEAD);
    await pass(HEAD);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('PR #7');
    await pass('b'.repeat(40));
    expect(sent).toHaveLength(2);
  });

  it('skips drafts, reports a merge without a message, and survives a throwing lander', async () => {
    const sent: string[] = [];
    const done = await landForkPrs({
      boardDir: root,
      prs: [{ number: 7 }, { number: 8, isDraft: true }, { number: 9 }],
      land: async (pr) => {
        if (pr === 9) throw new Error('boom');
        return { merged: true, reason: 'green' };
      },
      notifyPlanner: (t) => sent.push(t),
    });
    expect(done).toEqual([
      { pr: 7, merged: true, reason: 'green' },
      { pr: 9, merged: false, reason: 'boom' },
    ]);
    expect(sent).toEqual([]);
  });

  it('gatherFacts hands the fork PRs over without acting on them', () => {
    vi.stubEnv('AI_SDLC_RECONCILE_AUTHORS', 'maintainer');
    const forks: { number: number }[] = [];
    expect(gatherFacts(gh, root, root, forks)).toEqual([]);
    expect(forks).toEqual([
      { number: 7, headSha: HEAD, isDraft: false },
      { number: 8, isDraft: true },
    ]);
  });

  it('runs on the normal reconcile pass', async () => {
    vi.stubEnv('AI_SDLC_RECONCILE_AUTHORS', 'maintainer');
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const landFork = vi.fn(async () => ({ merged: true, reason: 'green' }));
    const boardDir = path.join(root, 'board');
    writeFileSync(path.join(root, 'x'), '');
    expect(
      await runDispatchCli(['reconcile', '--board-dir', boardDir], {
        cwd: root,
        ghRun: gh,
        landFork,
      }),
    ).toBe(0);
    expect(landFork.mock.calls).toEqual([[7]]);
    expect(stderr.mock.calls.join('')).toContain('fork PR #7 merged');
  });

  it('the production lander reads the repository and refuses when it cannot', async () => {
    const offline: Runner = async () => ({ stdout: '', stderr: 'offline', code: 1 });
    const none = await createForkLander({ repoRoot: root, runner: offline })(7);
    expect(none.merged).toBe(false);
    const noPolicy: Runner = async (_c, args) =>
      args[0] === 'repo'
        ? { stdout: 'o/r\n', stderr: '', code: 0 }
        : { stdout: '', stderr: 'offline', code: 1 };
    const r = await createForkLander({ repoRoot: root, runner: noPolicy })(7);
    expect(r).toMatchObject({ merged: false });
    expect(r.reason).toContain('from main');
  });
});
