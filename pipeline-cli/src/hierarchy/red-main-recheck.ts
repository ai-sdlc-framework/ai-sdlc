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
import { failingFilesCommand, isFailingFilesCommand } from '../steps/failing-files.js';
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
    // AISDLC-1830: a whole-suite command recorded earlier runs as its failing files.
    const toRun =
      manual && commandKind(command) === 'test' && !isFailingFilesCommand(command)
        ? await failingFilesCommand({
            items: parked.filter((r) => r.command === command).flatMap((r) => r.items),
            command,
            root: o.repoRoot,
            runner: o.runner,
          })
        : command;
    if (!toRun) continue;
    const run = await (o.onMain ?? runOnMain)({
      repoRoot: o.repoRoot,
      command: toRun,
      sha,
      runner: o.runner,
      everyStage: true,
    });
    if (run && 'refused' in run) continue;
    out.push({
      command,
      sha,
      passed: run?.passed === true,
      // The tick judges each task by its own items (AISDLC-1828).
      ...(run && !run.passed ? { items: run.items } : {}),
      startedAt,
    });
  }
  return out;
}
