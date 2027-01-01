/**
 * The live state of a running attempt (RFC-0072 Phase 4, AISDLC-1906): what it did last and what
 * it waits for. Known facts only, from files that exist; no model call. Read only.
 *
 * @module runs/live
 */

import { homedir } from 'node:os';
import path from 'node:path';

import { now as clockNow } from '../clock.js';
import { isClosedLifecycle, listDecisions } from '../decisions/projection.js';
import { readInflightManifest } from '../dispatch/board.js';
import { readPermissionBlocked } from '../hierarchy/permission-blocked.js';
import { queuedSince, VERIFY_SLOTS_ROOT_ENV } from '../runtime/verify-slots.js';
import type { Run } from './record.js';
import { readLastActivity, type ReaderEnv, type RunWindow } from './transcript.js';

/** A run whose transcripts were not written for this long is reported as idle. */
export const IDLE_AFTER_MS = 5 * 60_000;
export const MAX_LAST_CHARS = 1000;

export interface Waiting {
  reason: 'test-slot' | 'decision' | 'permission-prompt' | 'idle';
  since?: string;
  /** The decision's id, or the executor that shows the prompt. */
  detail?: string;
}

export interface RunLive {
  last?: { time: string; speaker: 'person' | 'agent' | 'tool'; agent: string; text: string };
  waiting: Waiting[];
}

export interface LiveSources {
  /** The project's main checkout, which holds the decision catalog. */
  root: string;
  boardDir: string;
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** Open decisions the task raised or its claim is blocked by, from the checkout and its worktree. */
function openDecisions(
  dirs: readonly string[],
  taskId: string,
  blockedBy: string | undefined,
): Waiting[] {
  const found = new Map<string, Waiting>();
  for (const workDir of dirs) {
    for (const d of listDecisions({ workDir }).decisions) {
      const mine =
        d.metadata.id === blockedBy ||
        d.spec.escalation?.taskId.toUpperCase() === taskId.toUpperCase();
      if (mine) {
        // The later directory wins: a worktree holds the newer state of what its task raised.
        if (isClosedLifecycle(d.status.lifecycle)) found.delete(d.metadata.id);
        else {
          found.set(d.metadata.id, {
            reason: 'decision',
            detail: d.metadata.id,
            since: d.metadata.created,
          });
        }
      }
    }
  }
  return [...found.values()];
}

export function readRunLive(
  run: Run,
  opts: ReaderEnv & LiveSources & { window: RunWindow; tailBytes?: number },
): RunLive {
  const env = opts.env ?? process.env;
  const taskId = run.taskId ?? '';
  const { entry, writtenMs } = readLastActivity(run, opts);
  let manifest: ReturnType<typeof readInflightManifest>;
  try {
    manifest = readInflightManifest(opts.boardDir, taskId);
  } catch {
    // moved or torn: the run record still names the worker
  }
  const waiting: Waiting[] = [];

  const slotsRoot = env[VERIFY_SLOTS_ROOT_ENV] || path.join(opts.home ?? homedir(), '.ai-sdlc');
  const queued = queuedSince(slotsRoot, taskId);
  if (queued !== undefined) waiting.push({ reason: 'test-slot', since: iso(queued) });

  const dirs = [opts.root, ...(manifest?.worktree ? [manifest.worktree] : [])];
  waiting.push(...openDecisions(dirs, taskId, manifest?.blockedBy).slice(0, 1));

  const executor = manifest?.workerId ?? run.worker;
  const prompt = executor ? readPermissionBlocked(opts.boardDir)[executor] : undefined;
  if (prompt !== undefined) {
    waiting.push({ reason: 'permission-prompt', detail: executor, since: String(prompt) });
  }

  if (writtenMs !== undefined && clockNow().getTime() - writtenMs >= IDLE_AFTER_MS) {
    waiting.push({ reason: 'idle', since: iso(writtenMs) });
  }

  if (!entry) return { waiting };
  const { time, speaker, agent, text } = entry;
  const short = text.length > MAX_LAST_CHARS ? `${text.slice(0, MAX_LAST_CHARS)}... (cut)` : text;
  return { last: { time, speaker, agent, text: short }, waiting };
}
