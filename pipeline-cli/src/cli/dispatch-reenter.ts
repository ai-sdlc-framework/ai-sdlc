/**
 * The `reenter` subcommand of `cli-dispatch` and the reconciler's in-process re-entry, loaded only
 * by the subcommands that need them (AISDLC-1658).
 *
 * @module cli/dispatch-reenter
 */

import { readFileSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { MAX_NOTE_CHARS } from '../dispatch/index.js';
import { findTaskFileRelative } from '../dor/dispatch-readiness.js';
import {
  acquireReconcileLockWithin,
  describeReconcileLockHolder,
  RECONCILE_LOCK_WAIT_MS,
  releaseReconcileLock,
} from '../hierarchy/reconcile-lock.js';
import { reenter, type ReenterResult } from '../hierarchy/reenter.js';
import { createSystemRunner } from '../hierarchy/system-runner.js';
import type { CommandRunner } from '../hierarchy/types.js';
import { checkDispatchCaller, loadOperational } from '../hierarchy/index.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board-dir.js';
import { parseArgv, resolveBaseSha } from './argv.js';
import type { DispatchCliDeps } from './dispatch.js';

/**
 * Read a feedback note from a file under the board directory or the temp
 * directory; anything else, a non-regular file, or one larger than the note limit
 * (4 bytes per character at most) is refused with a reason.
 */
export function readNoteFile(file: string, boardDir: string): { note: string } | { error: string } {
  try {
    const real = realpathSync(path.resolve(file));
    const roots = [boardDir, os.tmpdir()].map((r) => {
      try {
        return realpathSync(r);
      } catch {
        return path.resolve(r);
      }
    });
    if (
      !roots.some((r) => real === r || real.startsWith(r.endsWith(path.sep) ? r : r + path.sep))
    ) {
      return {
        error: `--note-file must be under the board directory or ${os.tmpdir()}; write the note there, or pass it with --note`,
      };
    }
    const st = statSync(real);
    if (!st.isFile()) return { error: '--note-file is not a regular file' };
    if (st.size > MAX_NOTE_CHARS * 4) {
      return {
        error: `--note-file is larger than the ${MAX_NOTE_CHARS}-character note limit; shorten the note`,
      };
    }
    return { note: readFileSync(real, 'utf-8') };
  } catch {
    return { error: '--note-file could not be read' };
  }
}

function resolveBoardDir(flags: Record<string, string>): string {
  return path.resolve(flags['board-dir'] ?? DEFAULT_BOARD_DIR);
}

/** Outcome of {@link runReenter}: the result, or the exit code and the refusal line. */
export type ReenterRun =
  | { ok: false; code: number; message: string }
  | {
      ok: true;
      result: ReenterResult;
      /** `--developer-round` was passed. */
      developerRound: boolean;
      /** The sender passed a note (`--note` or `--note-file`). */
      senderNote: boolean;
      workDir: string;
    };

/**
 * AISDLC-1488: how a session that may not run `reenter` asks the dispatch session for it. The dispatch hooks
 * module parses exactly this line from the planner session and runs the command (`classify` in
 * `ai-sdlc-plugin/hooks/hierarchy/dispatch.ts`).
 */
export const REENTER_REQUEST_HINT =
  'The planner asks for it by sending the dispatch session the single line ' +
  '`reenter <pr|task-id> [--executor-round|--developer-round] [--decision DEC-NNNN] [--note-file <absolute path>]`';

/**
 * The `reenter` subcommand up to its result, shared by the CLI and the reconciler.
 *
 * `startedBy` is a code-level argument, never read from argv, the environment or a file:
 * `'session'` (the CLI) requires the caller to be the running dispatch session, or, for
 * `reenter <pr> --executor-round` only, the planner (AISDLC-1481; that form holds the reconcile lock);
 * `'reconciler'` is passed only by {@link reconcilerRunner}, which the reconcile pass
 * builds for its own actions (AISDLC-1453). Both run the location checks (main checkout,
 * trusted board, install location) and the operational `requeue` grant.
 */
export function runReenter(
  argv: readonly string[],
  flags: Record<string, string>,
  boardDir: string,
  deps: DispatchCliDeps,
  startedBy: 'session' | 'reconciler',
): ReenterRun {
  const fail = (code: number, message: string): ReenterRun => ({ ok: false, code, message });
  const first = argv[1] !== undefined && !argv[1].startsWith('--') ? argv[1] : undefined;
  const target = first ?? flags['pr'] ?? flags['task-id'] ?? '';
  if (!target || target === 'true') {
    return fail(2, 'cli-dispatch reenter: pass a pull request number or a task id');
  }
  let note = flags['note'];
  if (note === undefined && flags['note-file']) {
    const read = readNoteFile(flags['note-file'], boardDir);
    if ('error' in read) return fail(2, `cli-dispatch reenter: ${read.error}`);
    note = read.note;
  }
  if (note === 'true') {
    return fail(2, 'cli-dispatch reenter: --note <text> (or --note-file <path>) needs a value');
  }
  const cwd = deps.cwd ?? process.cwd();
  // AISDLC-1481: the reconciler routes a no-match PR to the planner, so the planner may order
  // the executor round on a PR. Every other form keeps the dispatch session only.
  const executorRoundOnPr =
    startedBy === 'session' &&
    flags['executor-round'] !== undefined &&
    flags['developer-round'] === undefined &&
    flags['push-only'] === undefined &&
    /^#?\d+$/.test(target.trim());
  const caller =
    startedBy === 'reconciler'
      ? // The reconcile pass carries the trust the tick already has; the location checks
        // still run (no `identity` here, so they are never skipped).
        checkDispatchCaller({
          label: 'cli-dispatch reenter',
          cwd,
          boardDir,
          workDir: flags['work-dir'],
          worker: RECONCILER_WORKER,
          trustedBoard: deps.trustedBoard,
          installDir: deps.installDir,
          skipCallerIdentity: true,
        })
      : checkDispatchCaller({
          label: 'cli-dispatch reenter',
          cwd,
          boardDir,
          workDir: flags['work-dir'],
          worker: flags['worker'],
          identity: deps.identity,
          trustedBoard: deps.trustedBoard,
          installDir: deps.installDir,
          ...(executorRoundOnPr ? { allowedRoles: ['operator-dispatch', 'planner'] } : {}),
        });
  if (!caller.ok) {
    // AISDLC-1488: the planner asks by sending the dispatch session this one line; its host runs it.
    const ask = startedBy === 'session' ? `. ${REENTER_REQUEST_HINT}` : '';
    return fail(1, `${caller.reason}${ask}`);
  }
  // Sending a PR back to an executor is a kind of requeue: the same grant applies.
  const granted = deps.operational ?? loadOperational(cwd, cwd);
  if (!granted.has('requeue')) {
    return fail(
      1,
      'cli-dispatch reenter: refused; the repository policy does not grant requeue to the dispatch session. ' +
        'Raise it with `cli-decisions escalate` so the decision is recorded and routed',
    );
  }
  const workDir = path.resolve(flags['work-dir'] ?? cwd);
  const developerRound = flags['developer-round'] !== undefined;
  // The session's executor round never runs inside a reconcile pass: it holds the lock.
  // AISDLC-1518: it waits for the pass to end, up to a bound, instead of being refused at once.
  if (executorRoundOnPr) {
    const waitFlag = Number(flags['lock-wait-ms'] ?? process.env['AI_SDLC_REENTER_LOCK_WAIT_MS']);
    const waitMs = Number.isFinite(waitFlag) && waitFlag >= 0 ? waitFlag : RECONCILE_LOCK_WAIT_MS;
    if (!acquireReconcileLockWithin(boardDir, waitMs, { sleep: deps.sleepSync })) {
      return fail(
        1,
        `cli-dispatch reenter: refused; a reconcile pass still holds ${path.join(boardDir, 'reconcile.lock')} ` +
          `(${describeReconcileLockHolder(boardDir)}) after waiting ${waitMs} ms; the host retries it on the next tick`,
      );
    }
  }
  try {
    const result = reenter(
      {
        target,
        ...(note === undefined ? {} : { note }),
        ...(developerRound ? { developerRound: true } : {}),
        // AISDLC-1788: the reconciler composes its own notes; only a session's note is an order.
        ...(startedBy === 'session' && note !== undefined ? { plannerOrdered: true } : {}),
        ...(flags['push-only'] !== undefined ? { pushOnly: true } : {}),
        ...(flags['executor-round'] !== undefined ? { executorRound: true } : {}),
        ...(flags['decision'] && flags['decision'] !== 'true'
          ? { decisionId: flags['decision'] }
          : {}),
      },
      {
        boardDir,
        run: deps.ghRun ?? createSystemRunner(),
        cwd: workDir,
        reenteredBy: caller.name,
        resolveBaseSha: () => flags['base-sha'] ?? resolveBaseSha(workDir),
        resolveTaskFile: (id) => findTaskFileRelative(id, workDir),
      },
    );
    return { ok: true, result, developerRound, senderNote: Boolean(note?.trim()), workDir };
  } catch (err) {
    return fail(1, `cli-dispatch reenter: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    if (executorRoundOnPr) releaseReconcileLock(boardDir);
  }
}

/** Name the reconciler's re-entries record as `reenteredBy`. */
export const RECONCILER_WORKER = 'reconciler';

/**
 * AISDLC-1453: the runner the reconcile pass hands its action executor. A re-entry the
 * reconciler orders (`land-prep`, `review-resume`, `push-only-reenter`, the developer round)
 * runs in this process instead of a child `cli-dispatch reenter`, which would walk its parent
 * processes for a claude session and refuse when the host runs the pass. Every other
 * command goes to `base` unchanged. Only the exact argv `actionCommands` builds is matched.
 */
export function reconcilerRunner(
  base: CommandRunner,
  cliBin: string,
  deps: DispatchCliDeps,
): CommandRunner {
  const dispatchBin = path.join(cliBin, 'cli-dispatch.mjs');
  return (file, args, options) => {
    if (file !== 'node' || args[0] !== dispatchBin || args[1] !== 'reenter') {
      return base(file, args, options);
    }
    const argv = args.slice(1);
    const { flags } = parseArgv(argv);
    const run = runReenter(argv, flags, resolveBoardDir(flags), deps, 'reconciler');
    return run.ok
      ? { status: 0, stdout: `${JSON.stringify({ ok: true, ...run.result })}\n`, stderr: '' }
      : { status: run.code, stdout: '', stderr: `${run.message}\n` };
  };
}
