/**
 * The slow part of the red-main rule (AISDLC-1751), run as a detached tick job: for every parked
 * task, run its command again once `origin/main` has moved. Each sha is tried once: a run that
 * cannot be read counts as not passed and names no items, so it releases nothing and is not
 * repeated until main moves again. A refused
 * slot wait ran nothing: it gives no check, so a later tick tries the same sha again.
 */

import { now } from '../clock.js';
import { listParkedRedMain, type RedMainCheck } from '../dispatch/red-main.js';
import type { Runner } from '../runtime/exec.js';
import { failingFilesOnMain, isFailingFilesCommand } from '../steps/failing-files.js';
import { commandKind, fetchMainSha, isRecheckable, runOnMain } from '../steps/red-main-check.js';
import { loadFullRuns, loadVerification } from '../steps/verification-config.js';
import { verificationCommandList } from '../steps/verify-defaults.js';

export interface RecheckOptions {
  boardDir: string;
  repoRoot: string;
  runner: Runner;
  /** Test seam. */
  onMain?: typeof runOnMain;
}

export async function checkParkedOnMain(o: RecheckOptions): Promise<RedMainCheck[]> {
  const startedAt = now().toISOString();
  const parked = listParkedRedMain(o.boardDir);
  if (parked.length === 0) return [];
  const sha = await fetchMainSha(o.runner, o.repoRoot);
  if (!sha) return [];
  const configured = verificationCommandList(loadVerification(o.repoRoot));
  const due = new Set(
    parked
      .filter((r) => r.mainSha !== sha && isRecheckable(r.command, configured))
      .map((r) => r.command),
  );
  const manual = (await loadFullRuns(o.runner, o.repoRoot)) === 'manual';
  const out: RedMainCheck[] = [];
  for (const command of due) {
    // AISDLC-1830: failing files are looked up on `sha`, so a removed one cannot hold a task. A
    // whole-suite command recorded earlier runs as its failing files.
    let toRun: string | undefined = command;
    let unresolved: string[] = [];
    if (isFailingFilesCommand(command) || (manual && commandKind(command) === 'test')) {
      const plan = await failingFilesOnMain({
        items: parked.filter((r) => r.command === command).flatMap((r) => r.items),
        command,
        root: o.repoRoot,
        sha,
        runner: o.runner,
      });
      if (!plan) {
        console.error(`[red-main] cannot list the files of ${sha}; \`${command}\` is tried again`);
        continue;
      }
      toRun = plan.command;
      unresolved = plan.unresolved;
      if (unresolved.length > 0) {
        console.error(`[red-main] no single test file for: ${unresolved.join(', ')}`);
      }
    }
    const run = toRun
      ? await (o.onMain ?? runOnMain)({
          repoRoot: o.repoRoot,
          command: toRun,
          sha,
          runner: o.runner,
          everyStage: true,
        })
      : ({ passed: true } as const);
    if (run && 'refused' in run) continue;
    const passed = run?.passed === true && unresolved.length === 0;
    out.push({
      command,
      sha,
      passed,
      // The tick judges each task by its own items (AISDLC-1828).
      ...(run && !passed ? { items: [...(run.passed ? [] : run.items), ...unresolved] } : {}),
      startedAt,
    });
  }
  return out;
}
