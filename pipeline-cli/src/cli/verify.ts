/**
 * `cli-verify` (AISDLC-1830): the verification an agent runs itself, with the pipeline's scope and
 * a verify slot. Under `fullRuns: automatic` the configured commands run unchanged.
 *
 * Exit codes: 0 passed, 1 failed, 75 nothing was run (retry later).
 *
 * @module cli/verify
 */

import { defaultRunner, type Runner } from '../runtime/exec.js';
import type { VerifySlotDeps } from '../runtime/verify-slots.js';
import { loadFullRuns, loadVerification } from '../steps/verification-config.js';
import { formatVerifyFeedback, runVerifyCommands } from '../steps/verify-commands.js';
import { verificationCommandList } from '../steps/verify-defaults.js';

export const EXIT_RETRY = 75;

export interface VerifyCliOptions {
  cwd?: string;
  runner?: Runner;
  slotsRoot?: string;
  slotDeps?: VerifySlotDeps;
  out?: (line: string) => void;
}

export async function runVerifyCli(o: VerifyCliOptions = {}): Promise<number> {
  const runner = o.runner ?? defaultRunner;
  const out = o.out ?? ((line: string) => console.log(line));
  const from = o.cwd ?? process.cwd();
  const top = await runner('git', ['rev-parse', '--show-toplevel'], {
    cwd: from,
    allowFailure: true,
  });
  const cwd = (top.code === 0 && top.stdout.trim()) || from;
  const manual = (await loadFullRuns(runner, cwd)) === 'manual';
  const run = await runVerifyCommands({
    commands: verificationCommandList(loadVerification(cwd)),
    cwd,
    runner,
    exact: !manual,
    ...(o.slotsRoot ? { slotsRoot: o.slotsRoot } : {}),
    ...(o.slotDeps ? { slotDeps: o.slotDeps } : {}),
  });
  if (run.refused) {
    out(`[cli-verify] nothing was run: ${run.refused.reason}`);
    return EXIT_RETRY;
  }
  for (const r of run.results) out(`[cli-verify] ${r.summary}: ${r.command}`);
  if (run.ok) return 0;
  out(formatVerifyFeedback(run));
  return 1;
}
