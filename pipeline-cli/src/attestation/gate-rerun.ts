/**
 * AISDLC-1758: evaluate the PR gate again once a clean-room verdict arrived.
 *
 * The verdict writer only writes the ref, so a gate that already failed for the missing record
 * stays red. Re-run its failed jobs. A gate still running may have read the ref before it was
 * written: wait for it to finish, then look at what it concluded.
 *
 * @module attestation/gate-rerun
 */

import type { Runner } from '../runtime/exec.js';

export const GATE_WORKFLOW = 'ai-sdlc-gate.yml';

export interface GateRerunOpts {
  runner: Runner;
  cwd?: string;
  repository: string;
  headSha: string;
  pollMs?: number;
  maxPolls?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface GateRerunResult {
  ok: boolean;
  action: 'rerun' | 'none';
  detail: string;
}

interface GateRun {
  id: number;
  status: string;
  conclusion: string | null;
}

export async function rerunGateForHead(opts: GateRerunOpts): Promise<GateRerunResult> {
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  const pollMs = opts.pollMs ?? 60_000;
  const maxPolls = opts.maxPolls ?? 60;
  const gh = (args: string[]) => opts.runner('gh', args, { cwd: opts.cwd, allowFailure: true });
  let last = 'the gate is still running';
  for (let poll = 0; poll < maxPolls; poll++) {
    if (poll > 0) await sleep(pollMs);
    const out = await gh([
      'api',
      `repos/${opts.repository}/actions/workflows/${GATE_WORKFLOW}/runs?head_sha=${opts.headSha}&event=pull_request&per_page=100`,
      '--jq',
      '.workflow_runs[] | {id, status, conclusion}',
    ]);
    if (out.code !== 0) {
      last = `the gate runs could not be read: ${out.stderr.trim()}`;
      continue;
    }
    const runs = out.stdout
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => JSON.parse(l) as GateRun)
      .sort((a, b) => b.id - a.id);
    if (runs.length === 0) {
      return { ok: true, action: 'none', detail: 'no gate run exists for this head' };
    }
    if (runs.some((r) => r.status !== 'completed')) {
      last = 'the gate is still running';
      continue;
    }
    // A run cancelled by a newer one says nothing; read the newest that reached a result.
    const run = runs.find((r) => r.conclusion !== 'cancelled') ?? runs[0]!;
    if (run.conclusion !== 'failure' && run.conclusion !== 'cancelled') {
      return { ok: true, action: 'none', detail: `gate run ${run.id} is ${run.conclusion}` };
    }
    const rerun = await gh([
      'api',
      '--method',
      'POST',
      `repos/${opts.repository}/actions/runs/${run.id}/rerun-failed-jobs`,
    ]);
    if (rerun.code === 0) {
      return { ok: true, action: 'rerun', detail: `re-ran the failed jobs of gate run ${run.id}` };
    }
    last = `re-running gate run ${run.id} failed: ${rerun.stderr.trim()}`;
  }
  return { ok: false, action: 'none', detail: last };
}
