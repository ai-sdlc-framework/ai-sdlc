/** AISDLC-1833: the reconcile pass keeps a `close-superseded` answer for an unchanged PR. */

import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import type { CommandRunner } from '../hierarchy/types.js';
import { runDispatchCli } from './dispatch.js';

let root: string;
let board: string;
let printed: string;
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'dispatch-superseded-'));
  board = path.join(root, 'board');
  printed = '';
  vi.stubEnv('AI_SDLC_RECONCILE_AUTHORS', 'me');
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    printed += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  removeFixtureDir(root);
});

const ok = (stdout: string) => ({ status: 0, stdout, stderr: '' });

function passRunner(answer: { status: number; stdout: string; stderr: string }) {
  let calls = 0;
  const run: CommandRunner = (file, args) => {
    const a = args.join(' ');
    if (file === 'node' && args.includes('close-superseded')) {
      calls++;
      return answer;
    }
    if (a.startsWith('pr list --state open')) {
      return ok(
        JSON.stringify([
          {
            number: 20,
            title: 'chore(docs): file x',
            headRefName: 'ai-sdlc/file-x',
            headRefOid: 'd'.repeat(40),
            isDraft: false,
            mergeStateStatus: 'CLEAN',
            isCrossRepository: false,
            author: { login: 'me' },
            files: [{ path: 'docs/x.md' }],
          },
        ]),
      );
    }
    if (a.includes('statusCheckRollup')) {
      return ok(
        JSON.stringify({
          statusCheckRollup: [{ name: 'ai-sdlc/pr-ready', conclusion: 'FAILURE' }],
        }),
      );
    }
    if (a === 'rev-parse origin/main') return ok('a'.repeat(40));
    return ok('');
  };
  return { run, calls: () => calls };
}

const reconcileTwice = async (run: CommandRunner) => {
  for (let i = 0; i < 2; i++) {
    await runDispatchCli(['reconcile', '--board-dir', board], { cwd: root, ghRun: run });
  }
};

describe('reconcile and close-superseded (AISDLC-1833)', () => {
  it('keeps a final "not closed" answer', async () => {
    const r = passRunner({ status: 3, stdout: '{"notClosed":20,"final":true}\n', stderr: '' });
    await reconcileTwice(r.run);
    expect(r.calls()).toBe(1);
  });

  it.each([
    ['a failed read', { status: 3, stdout: '', stderr: 'x' }],
    ['a crashed command', { status: 1, stdout: '', stderr: 'x' }],
  ])('asks again after %s', async (_name, answer) => {
    const r = passRunner(answer);
    await reconcileTwice(r.run);
    expect(r.calls()).toBe(2);
  });

  it('records the superseding PR when the command closed it', async () => {
    const r = passRunner(ok('{"closed":20,"supersededBy":99}\n'));
    await reconcileTwice(r.run);
    expect(printed).toContain('superseded by #99');
  });

  it('prints the final marker only when the answer can be kept', async () => {
    const view = (isCrossRepository: boolean | undefined): CommandRunner => {
      return () =>
        isCrossRepository === undefined
          ? { status: 1, stdout: '', stderr: 'down' }
          : ok(JSON.stringify({ state: 'OPEN', isCrossRepository }));
    };
    const call = (run: CommandRunner) =>
      runDispatchCli(['close-superseded', '20', '--board-dir', board], { cwd: root, ghRun: run });
    expect(await call(view(true))).toBe(3);
    expect(printed).toBe('{"notClosed":20,"final":true}\n');
    printed = '';
    expect(await call(view(undefined))).toBe(3);
    expect(printed).toBe('');
  });
});
