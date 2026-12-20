/**
 * The repair catalogue of the gap watchdog (RFC-0064 OQ-2, AISDLC-1526): the closed list of repairs the
 * watchdog may make without a person. Every entry is idempotent, stops no running work and discards no
 * unrecorded state. ADDING AN ENTRY NEEDS A DECISION RECORD; `watchdog-repairs.test.ts` pins the list, so
 * adding or removing an id fails that test until the record exists and the list is updated.
 *
 * The hold rule (OQ-2, the two catalogues): `requeue-claim` does not run while the board is held,
 * whoever set the hold (`cli-hierarchy hold`, the canary or the budget pacer all write `.hold`). The
 * other three still run under a hold. A requeue skipped for a hold is recorded with the hold's reason.
 *
 * Every attempt is appended to `watchdog.jsonl`. A repair that fails is retried on the next run at most
 * {@link MAX_REPAIR_FAILURES} times in a row; after that the item is a report and nothing retries it.
 */

import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { readHold } from './hold.js';
import type { ReportRow } from './watchdog.js';

export const WATCHDOG_LOG_FILE = 'watchdog.jsonl';

/** The closed catalogue. Do not add an id without a decision record. */
export const REPAIR_IDS = [
  'fallback-tick',
  'requeue-claim',
  'rebuild-forwarder',
  'retry-control-line',
] as const;
export type RepairId = (typeof REPAIR_IDS)[number];

/** A failing repair is retried on the next run this many times in a row, then becomes a report. */
export const MAX_REPAIR_FAILURES = 3;

export type RepairResult = 'done' | 'failed' | 'skipped';

/** One line of `watchdog.jsonl` for a repair attempt. */
export interface RepairAttempt {
  at: string;
  repair: RepairId;
  row: string;
  item: string;
  action: string;
  result: RepairResult;
  detail?: string;
  /** Set on a requeue skipped for a hold: the hold's reason. */
  holdReason?: string;
}

export interface RepairOutcome {
  ok: boolean;
  detail?: string;
  /**
   * The repair could not tell whether to act, so it did nothing. Recorded as `skipped`, which does not
   * count toward {@link MAX_REPAIR_FAILURES}: the next run asks again (AISDLC-1642).
   */
  skipped?: boolean;
}

/** What the repairs act through. The CLI wires the real ones; tests pass fakes. */
export interface RepairActuators {
  /** Move a claim whose executor is gone back to the queue. */
  requeueClaim: (taskId: string) => RepairOutcome;
  /** Rebuild the webhook forwarder through the existing repair path. */
  rebuildForwarder: () => RepairOutcome;
  /** Send a control line again, once the reconcile lock is free. */
  retryControlLine: (requestId: string) => RepairOutcome;
}

export function recordRepairAttempt(boardDir: string, attempt: RepairAttempt): void {
  appendFileSync(
    path.join(boardDir, WATCHDOG_LOG_FILE),
    JSON.stringify({ repairAttempt: attempt }) + '\n',
  );
}

/** The attempts of one repair on one item, oldest first (the tail of the log is enough). */
function attemptsFor(boardDir: string, repair: RepairId, item: string): RepairAttempt[] {
  let text: string;
  try {
    text = readFileSync(path.join(boardDir, WATCHDOG_LOG_FILE), 'utf8').slice(-400_000);
  } catch {
    return [];
  }
  const out: RepairAttempt[] = [];
  for (const line of text.split('\n')) {
    if (!line.includes('"repairAttempt"')) continue;
    try {
      const a = (JSON.parse(line) as { repairAttempt?: RepairAttempt }).repairAttempt;
      if (a && a.repair === repair && a.item === item) out.push(a);
    } catch {
      /* a cut first line or a bad line contributes nothing */
    }
  }
  return out;
}

/** Failed attempts in a row at the end of the item's history (a skip neither counts nor resets). */
export function consecutiveFailures(boardDir: string, repair: RepairId, item: string): number {
  let n = 0;
  for (const a of attemptsFor(boardDir, repair, item).reverse()) {
    if (a.result === 'skipped') continue;
    if (a.result !== 'failed') break;
    n++;
  }
  return n;
}

/** True once a repair has failed {@link MAX_REPAIR_FAILURES} runs in a row on the item. */
export function repairExhausted(boardDir: string, repair: RepairId, item: string): boolean {
  return consecutiveFailures(boardDir, repair, item) >= MAX_REPAIR_FAILURES;
}

/** The repair for an item of a row, or null. Only gap items are repaired. */
function repairFor(row: ReportRow, item: { id: string; detail?: string }): RepairId | null {
  switch (row.repairId) {
    case 'requeue-claim':
      // a claim whose verdict is already written is dropped by the tick, not requeued;
      // `no heartbeat, executor alive` is a report only (AISDLC-1666)
      return /^executor pid \d+ is gone$|^no heartbeat$/.test(item.detail ?? '')
        ? 'requeue-claim'
        : null;
    case 'rebuild-forwarder':
      return item.id === 'webhook' ? 'rebuild-forwarder' : null;
    case 'retry-control-line':
      return 'retry-control-line';
    default:
      return null; // fallback-tick is made by the scheduler (host-liveness.ts), not by this run
  }
}

/**
 * Run the catalogue over the gap items of the evaluated rows. Marks an exhausted item as a report
 * (`repairReport`) and returns the attempts made or skipped in this run.
 */
export function runRepairs(
  boardDir: string,
  rows: ReportRow[],
  now: Date,
  actuators: RepairActuators,
): RepairAttempt[] {
  const attempts: RepairAttempt[] = [];
  for (const row of rows) {
    for (const item of row.pending) {
      if (!item.gap) continue;
      const repair = repairFor(row, item);
      if (!repair) continue;
      const base = { at: now.toISOString(), repair, row: row.id, item: item.id, action: repair };
      if (repairExhausted(boardDir, repair, item.id)) {
        item.repairReport = `${repair} failed ${MAX_REPAIR_FAILURES} runs in a row; needs a person`;
        continue;
      }
      let attempt: RepairAttempt;
      const hold = repair === 'requeue-claim' ? readHold(boardDir) : null;
      if (hold) {
        attempt = {
          ...base,
          result: 'skipped',
          detail: `the board is held: ${hold.reason}`,
          holdReason: hold.reason,
        };
      } else {
        let outcome: RepairOutcome;
        try {
          outcome =
            repair === 'requeue-claim'
              ? actuators.requeueClaim(item.id)
              : repair === 'rebuild-forwarder'
                ? actuators.rebuildForwarder()
                : actuators.retryControlLine(item.id);
        } catch (err) {
          outcome = { ok: false, detail: err instanceof Error ? err.message : String(err) };
        }
        attempt = {
          ...base,
          result: outcome.skipped ? 'skipped' : outcome.ok ? 'done' : 'failed',
          ...(outcome.detail ? { detail: outcome.detail } : {}),
        };
        if (outcome.skipped) item.repairReport = outcome.detail;
      }
      recordRepairAttempt(boardDir, attempt);
      attempts.push(attempt);
      if (attempt.result === 'failed' && repairExhausted(boardDir, repair, item.id)) {
        item.repairReport = `${repair} failed ${MAX_REPAIR_FAILURES} runs in a row; needs a person`;
      }
    }
  }
  return attempts;
}
