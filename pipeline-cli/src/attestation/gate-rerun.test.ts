/** AISDLC-1758: the gate is evaluated again once a clean-room verdict arrived. */

import { describe, expect, it } from 'vitest';
import type { Runner } from '../runtime/exec.js';
import { rerunGateForHead } from './gate-rerun.js';

type Run = { id: number; status: string; conclusion: string | null };
const run = (id: number, status: string, conclusion: string | null): Run => ({
  id,
  status,
  conclusion,
});

/** Each read of the run list serves the next entry; the last one repeats. */
function fake(reads: Array<Run[] | null>, rerunCodes: number[] = [0]) {
  const reruns: string[] = [];
  let read = 0;
  const runner: Runner = async (_c, args) => {
    if (args.includes('POST')) {
      reruns.push(args.at(-1)!);
      const code = rerunCodes[Math.min(reruns.length - 1, rerunCodes.length - 1)]!;
      return { stdout: '', stderr: 'busy', code };
    }
    const runs = reads[Math.min(read++, reads.length - 1)]!;
    if (runs === null) return { stdout: '', stderr: 'down', code: 1 };
    return { stdout: runs.map((r) => JSON.stringify(r)).join('\n'), stderr: '', code: 0 };
  };
  const go = (maxPolls = 5) =>
    rerunGateForHead({
      runner,
      repository: 'o/r',
      headSha: 'a'.repeat(40),
      maxPolls,
      sleep: async () => {},
    });
  return { go, reruns };
}

describe('rerunGateForHead', () => {
  it('re-runs the failed jobs of a failed gate', async () => {
    const f = fake([[run(5, 'completed', 'failure')]]);
    expect(await f.go()).toMatchObject({ ok: true, action: 'rerun' });
    expect(f.reruns).toEqual(['repos/o/r/actions/runs/5/rerun-failed-jobs']);
  });

  it('waits for a gate that is still running, then re-runs it', async () => {
    const f = fake([[run(5, 'in_progress', null)], null, [run(5, 'completed', 'failure')]]);
    expect(await f.go()).toMatchObject({ action: 'rerun' });
    expect(f.reruns).toHaveLength(1);
  });

  it('leaves a green gate and a head with no run alone', async () => {
    expect(await fake([[run(5, 'completed', 'success')]]).go()).toMatchObject({ action: 'none' });
    expect(await fake([[]]).go()).toMatchObject({ ok: true, action: 'none' });
  });

  it('reads past a cancelled duplicate run', async () => {
    const f = fake([[run(6, 'completed', 'cancelled'), run(5, 'completed', 'failure')]]);
    await f.go();
    expect(f.reruns).toEqual(['repos/o/r/actions/runs/5/rerun-failed-jobs']);
  });

  it('retries a refused re-run and gives up with the reason', async () => {
    const f = fake([[run(5, 'completed', 'failure')]], [1, 0]);
    expect(await f.go()).toMatchObject({ ok: true, action: 'rerun' });
    const stuck = await fake([[run(5, 'queued', null)]]).go(2);
    expect(stuck).toEqual({ ok: false, action: 'none', detail: 'the gate is still running' });
  });
});
