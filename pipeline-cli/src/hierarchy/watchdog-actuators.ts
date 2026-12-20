/**
 * The real actuators of the watchdog repair catalogue (AISDLC-1526). Each one acts through an existing
 * path: the reaper's `requeueInflight`, the webhook repair, and a fresh message request. None stops a
 * session or removes a file other than its own marker.
 *
 * AISDLC-1642: a claim whose branch already has an open or merged PR delivered before its executor
 * died. It is retired with a success verdict, never requeued.
 *
 * AISDLC-1666: a claim whose task has a `done/` completion marker or success verdict is dropped.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { now as clockNow } from '../clock.js';
import {
  dropFinishedClaim,
  readInflightManifest,
  requeueInflight,
  writeVerdict,
} from '../dispatch/board.js';
import { DEFAULT_REQUEUE_RETRY_LIMIT } from '../dispatch/session-reaper.js';
import type { DispatchManifest } from '../dispatch/types.js';
import { cachedGh, GH_READ_TTL_MS } from './gh-read-cache.js';
import { writeMessageRequest, MESSAGE_REQUEST_DIR } from './message-request.js';
import { snapshotPrForBranch } from './pr-snapshot.js';
import { acquireReconcileLock, releaseReconcileLock } from './reconcile-lock.js';
import { listLanding } from './reconcile.js';
import type { RepairActuators, RepairOutcome } from './watchdog-repairs.js';
import type { HierarchyDeps } from './types.js';
import { webhookHealth } from './webhook.js';
import { makeWebhookRepair, type WebhookRepair } from './webhook-repair.js';

export interface ActuatorOptions {
  now?: () => Date;
  /** Replaces the webhook repair and its health reading (tests). */
  webhook?: { repair: WebhookRepair; health: () => Parameters<WebhookRepair['eligible']>[0] };
}

/** `pr` absent: no open or merged PR. `error`: GitHub could not be asked, so delivery is unknown. */
type PrLookup = { pr?: number; error?: string };

/** A `done/` completion marker, or a success verdict: the task is finished. */
function hasDoneMarker(boardDir: string, taskId: string): boolean {
  const file = (suffix: string): string => path.join(boardDir, 'done', `${taskId}${suffix}`);
  if (existsSync(file('.completed.json'))) return true;
  try {
    const v = JSON.parse(readFileSync(file('.verdict.json'), 'utf8')) as { outcome?: string };
    return v.outcome === 'success';
  } catch {
    return false;
  }
}

/**
 * The open or merged PR of a claim's branch: the landing records, then the stored PR snapshot, and
 * only when neither names one a cached `gh` read (a PR opened since the last reconcile pass). This
 * runs only when a claim is about to be requeued, not on every tick.
 */
function deliveredPr(
  boardDir: string,
  manifest: DispatchManifest,
  hierarchy: HierarchyDeps | undefined,
): PrLookup {
  const { branch } = manifest;
  if (!branch) return {};
  // A re-entry or fix round starts with its PR already open: that PR is not evidence of delivery
  // unless it has merged since (AISDLC-1666).
  const before = [manifest.resume?.prNumber, manifest.fixesPr];
  const found = (pr: number | undefined): pr is number => pr !== undefined && !before.includes(pr);

  const landing = listLanding(boardDir)
    .filter((r) => r.headBranch === branch && !r.closedUnlanded)
    .find((r) => r.landed !== undefined || found(r.pr))?.pr;
  if (landing !== undefined) return { pr: landing };
  const open = snapshotPrForBranch(boardDir, branch);
  if (found(open)) return { pr: open };
  if (!hierarchy) return {};

  const r = cachedGh(
    hierarchy.run,
    `claim-pr:${branch}`,
    ['pr', 'list', '--head', branch, '--state', 'all', '--json', 'number,state,isCrossRepository'],
    { cwd: hierarchy.cwd, events: true },
    GH_READ_TTL_MS,
  );
  if (r.status !== 0) return { error: r.stderr.trim() || `gh exited ${r.status}` };
  try {
    const rows = JSON.parse(r.stdout) as {
      number: number;
      state: string;
      isCrossRepository?: boolean;
    }[];
    const pr = rows
      .filter((p) => p.isCrossRepository !== true)
      .find((p) => p.state === 'MERGED' || (p.state === 'OPEN' && found(p.number)))?.number;
    return pr === undefined ? {} : { pr };
  } catch {
    return { error: 'unreadable gh output' };
  }
}

export function createRepairActuators(
  boardDir: string,
  hierarchy: HierarchyDeps | undefined,
  opts: ActuatorOptions = {},
): RepairActuators {
  const now = opts.now ?? clockNow;
  return {
    requeueClaim: (taskId): RepairOutcome => {
      const manifest = readInflightManifest(boardDir, taskId);
      if (!manifest) return { ok: true, detail: 'no longer claimed' };
      if (hasDoneMarker(boardDir, taskId)) {
        dropFinishedClaim(boardDir, taskId);
        return { ok: true, detail: 'done/ already records the task, claim dropped' };
      }
      const delivered = deliveredPr(boardDir, manifest, hierarchy);
      if (delivered.error !== undefined) {
        // Not a failed repair: one gh error is replayed from the read cache for minutes and must
        // not exhaust the retry budget of a dead claim.
        return {
          ok: false,
          skipped: true,
          detail: `not requeued, PR lookup failed: ${delivered.error}`,
        };
      }
      if (delivered.pr !== undefined) {
        writeVerdict(boardDir, {
          schemaVersion: 'v1',
          taskId,
          outcome: 'success',
          prNumber: delivered.pr,
          pushedBranch: manifest.branch,
          completedAt: now().toISOString(),
          workerId: manifest.workerId ?? 'watchdog',
          notes: `written by the watchdog requeue-claim repair: the executor is gone and PR #${delivered.pr} exists for ${manifest.branch}`,
        });
        return { ok: true, detail: `delivered as PR #${delivered.pr}, not requeued` };
      }
      const prior = Number.isInteger(manifest.retryCount) ? (manifest.retryCount as number) : 0;
      if (prior + 1 > DEFAULT_REQUEUE_RETRY_LIMIT) {
        return {
          ok: false,
          detail: `requeued ${prior} time(s) already, limit ${DEFAULT_REQUEUE_RETRY_LIMIT}`,
        };
      }
      return requeueInflight(boardDir, taskId, prior + 1)
        ? { ok: true, detail: `requeued, retry ${prior + 1}` }
        : { ok: false, detail: 'the claim changed while it was read' };
    },
    rebuildForwarder: (): RepairOutcome => {
      const w =
        opts.webhook ??
        (hierarchy
          ? { repair: makeWebhookRepair(hierarchy), health: () => webhookHealth(hierarchy) }
          : undefined);
      if (!w) return { ok: false, detail: 'no hierarchy context to rebuild the forwarder' };
      if (!w.repair.eligible(w.health()))
        return { ok: true, detail: 'the forwarder row is not bad now' };
      const r = w.repair.run();
      return { ok: r.ok, detail: `${r.action}${r.detail ? `: ${r.detail}` : ''}` };
    },
    retryControlLine: (requestId): RepairOutcome => {
      const dir = path.join(boardDir, MESSAGE_REQUEST_DIR);
      const file = path.join(dir, `${requestId}.json`);
      if (!existsSync(file)) return { ok: true, detail: 'the request is gone' };
      if (existsSync(path.join(dir, `${requestId}.delivered`)))
        return { ok: true, detail: 'delivered' };
      const req = JSON.parse(readFileSync(file, 'utf8')) as { to?: string; text?: string };
      if (
        typeof req.to !== 'string' ||
        typeof req.text !== 'string' ||
        !/\breenter\b/.test(req.text)
      ) {
        return { ok: true, detail: 'not a reenter control line; left as it is' };
      }
      // Only a free lock: the line was refused while a reconcile pass held it.
      if (!acquireReconcileLock(boardDir, now())) {
        return { ok: false, detail: 'the reconcile lock is still held' };
      }
      releaseReconcileLock(boardDir);
      const id = writeMessageRequest(boardDir, req.to, req.text, now());
      writeFileSync(path.join(dir, `${requestId}.retried`), id);
      return { ok: true, detail: `sent again as ${id}` };
    },
  };
}
