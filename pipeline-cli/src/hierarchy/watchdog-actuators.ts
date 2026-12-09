/**
 * The real actuators of the watchdog repair catalogue (AISDLC-1526). Each one acts through an existing
 * path: the reaper's `requeueInflight`, the webhook repair, and a fresh message request. None stops a
 * session or removes a file other than its own marker.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { now as clockNow } from '../clock.js';
import { readInflightManifest, requeueInflight } from '../dispatch/board.js';
import { DEFAULT_REQUEUE_RETRY_LIMIT } from '../dispatch/session-reaper.js';
import { writeMessageRequest, MESSAGE_REQUEST_DIR } from './message-request.js';
import { acquireReconcileLock, releaseReconcileLock } from './reconcile-lock.js';
import type { RepairActuators, RepairOutcome } from './watchdog-repairs.js';
import type { HierarchyDeps } from './types.js';
import { webhookHealth } from './webhook.js';
import { makeWebhookRepair, type WebhookRepair } from './webhook-repair.js';

export interface ActuatorOptions {
  now?: () => Date;
  /** Replaces the webhook repair and its health reading (tests). */
  webhook?: { repair: WebhookRepair; health: () => Parameters<WebhookRepair['eligible']>[0] };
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
