/**
 * The hand-off table of the gap watchdog (RFC-0064, AISDLC-1523): one declared row per hand-off in the
 * dispatch workflow, in code. A row names its marker reader, owner, limit rule, outcome and repair id
 * (unused until the repair tasks of the RFC land). The watchdog, `status` and the docs are checked
 * against this list.
 *
 * Limits follow one rule (RFC-0064 OQ-4): a row that has a limit today keeps that value and where it is
 * read from; a machine-owned row with no limit today gets three missed ticks; a row that waits on a
 * person gets 60 minutes. An override for a row with no limit today comes from the `watchdog` block of
 * `.ai-sdlc/pr-lifecycle.yaml`.
 */

import { existsSync, readFileSync } from 'node:fs';

import {
  readBriefToQueue,
  readClaimToVerdict,
  readComponentLiveness,
  readControlLine,
  readDecisionAtOperator,
  readDecisionToResearch,
  readDiskGrowth,
  readEscalationToAnswer,
  readFailedVerdict,
  readHostWarning,
  readMergeToLanded,
  readPrHeld,
  readPrToMerge,
  readQueueToClaim,
  readStagedTrial,
  readUnfiledTasks,
  readVerdictToDispatch,
  readWorktreeToRemoval,
  STAGED_TRIAL_STALL_RUNS,
  type PendingItem,
  type WatchdogContext,
} from './handoff-readers.js';
import { DEFAULT_DRAIN_STALL_MINUTES, DEFAULT_STUCK_AFTER_MINUTES } from './drain-stall.js';
import { HOST_TICK_INTERVAL_MS, MISSED_TICKS } from './host-liveness.js';
import { WATCHDOG_OVERRIDABLE_ROWS } from './pr-lifecycle-config.js';
import { AGING_WINDOW_MS } from './reconcile.js';
import { configPath } from './thresholds.js';
import { WORKTREE_SWEEP_DEFAULTS } from '../steps/00-worktree-disposition.js';

export type RowOutcome = 'repair' | 'report' | 'escalation';

/** Where a row's limit comes from. */
export type LimitRule =
  | { kind: 'drain-stall' }
  | { kind: 'stuck-pr' }
  | { kind: 'pr-aging' }
  | { kind: 'host-tick' }
  | { kind: 'worktree-removal' }
  | { kind: 'machine' }
  | { kind: 'disk' }
  | { kind: 'raised' }
  | { kind: 'run-count' }
  | { kind: 'research' }
  | { kind: 'proposal' }
  | { kind: 'person' };

export interface HandoffRow {
  id: string;
  name: string;
  /** The marker the reader looks at. */
  marker: string;
  owner: string;
  limit: LimitRule;
  outcome: RowOutcome;
  /** The repair a later task attaches; unused here. */
  repairId: string | null;
  read: (ctx: WatchdogContext) => PendingItem[];
}

/** Three missed host ticks, in seconds (90). */
export const MACHINE_LIMIT_SECONDS = (MISSED_TICKS * HOST_TICK_INTERVAL_MS) / 1000;
/** A row that waits on a person, in seconds (60 minutes). */
export const PERSON_LIMIT_SECONDS = 60 * 60;
/** An open planner-tier decision with no research started, in seconds (30 minutes, AISDLC-1754). */
export const RESEARCH_LIMIT_SECONDS = 30 * 60;
/** A proposed task neither filed nor dropped (3 days, AISDLC-1774). */
export const PROPOSAL_LIMIT_SECONDS = 3 * 24 * 60 * 60;

export const HANDOFF_ROWS: readonly HandoffRow[] = [
  {
    id: 'brief-to-queue',
    name: 'Brief to queue',
    marker: 'briefs/*.md',
    owner: 'tick',
    limit: { kind: 'machine' },
    outcome: 'repair',
    repairId: 'fallback-tick',
    read: readBriefToQueue,
  },
  {
    id: 'queue-to-claim',
    name: 'Queue to claim',
    marker: 'queue/<id>.dispatch.json',
    owner: 'tick, executor',
    limit: { kind: 'drain-stall' },
    outcome: 'repair',
    repairId: null,
    read: readQueueToClaim,
  },
  {
    id: 'claim-to-verdict',
    name: 'Claim to verdict',
    marker: 'inflight/<id>.state.json',
    owner: 'executor',
    limit: { kind: 'machine' },
    outcome: 'repair',
    repairId: 'requeue-claim',
    read: readClaimToVerdict,
  },
  {
    id: 'verdict-to-dispatch',
    name: 'Verdict to dispatch',
    marker: 'done/ or failed/ verdict',
    owner: 'host',
    limit: { kind: 'machine' },
    outcome: 'repair',
    repairId: null,
    read: readVerdictToDispatch,
  },
  {
    id: 'failed-verdict',
    name: 'Failed verdict to retry or escalation',
    marker: 'failed/<id>',
    owner: 'host, planner',
    limit: { kind: 'person' },
    outcome: 'escalation',
    repairId: null,
    read: readFailedVerdict,
  },
  {
    id: 'pr-to-merge',
    name: 'PR to merge',
    marker: 'landing/<pr>.json',
    owner: 'reconcile',
    limit: { kind: 'pr-aging' },
    outcome: 'report',
    repairId: null,
    read: readPrToMerge,
  },
  {
    id: 'pr-held-for-planner',
    name: 'PR held for planner',
    marker: 'landing record with route-to-planner',
    owner: 'planner',
    limit: { kind: 'stuck-pr' },
    outcome: 'escalation',
    repairId: null,
    read: readPrHeld,
  },
  {
    id: 'merge-to-landed',
    name: 'Merge to landed',
    marker: 'landing record of a merged PR',
    owner: 'reconcile',
    limit: { kind: 'pr-aging' },
    outcome: 'repair',
    repairId: null,
    read: readMergeToLanded,
  },
  {
    id: 'control-line',
    name: 'Control line (reenter)',
    marker: 'message-requests/<id>.json and its .delivered reply',
    owner: 'host',
    limit: { kind: 'machine' },
    outcome: 'repair',
    repairId: 'retry-control-line',
    read: readControlLine,
  },
  {
    id: 'escalation-to-answer',
    name: 'Escalation to answer',
    marker: 'escalations/*.json',
    owner: 'planner, operator',
    limit: { kind: 'person' },
    outcome: 'escalation',
    repairId: null,
    read: readEscalationToAnswer,
  },
  {
    id: 'decision-at-operator',
    name: 'Decision at the operator tier',
    marker: 'decision events: open, current tier operator',
    owner: 'operator',
    limit: { kind: 'person' },
    outcome: 'escalation',
    repairId: null,
    read: readDecisionAtOperator,
  },
  {
    id: 'decision-to-research',
    name: 'Decision to research',
    marker: 'decision events: open at the planner tier; research/<id>.json, evidence ledger',
    owner: 'planner',
    limit: { kind: 'research' },
    outcome: 'report',
    repairId: null,
    read: readDecisionToResearch,
  },
  {
    id: 'worktree-to-removal',
    name: 'Worktree to removal',
    marker: 'sweep disposition',
    owner: 'tick',
    limit: { kind: 'worktree-removal' },
    outcome: 'repair',
    repairId: null,
    read: readWorktreeToRemoval,
  },
  {
    id: 'component-liveness',
    name: 'Component liveness',
    marker: 'host tick time, scheduler pid, webhook, judgment records, executor cap',
    owner: 'each component',
    limit: { kind: 'host-tick' },
    outcome: 'repair',
    repairId: 'rebuild-forwarder',
    read: readComponentLiveness,
  },
  {
    id: 'disk-growth',
    name: 'Disk growth',
    marker: 'disk-report.json',
    owner: 'planner',
    limit: { kind: 'disk' },
    outcome: 'report',
    repairId: null,
    read: readDiskGrowth,
  },
  {
    id: 'host-warning',
    name: 'Host warning',
    marker: 'host-warnings.json',
    owner: 'control service, planner',
    limit: { kind: 'raised' },
    outcome: 'report',
    repairId: null,
    read: readHostWarning,
  },
  {
    id: 'staged-trial',
    name: 'Staged review trial',
    marker: '_staged-review/<task>/dispatch.json',
    owner: 'planner',
    limit: { kind: 'run-count' },
    outcome: 'report',
    repairId: null,
    read: readStagedTrial,
  },
  {
    id: 'unfiled-task',
    // The report prints the name, so it carries the instruction.
    name: 'Unfiled task: file, timebox or drop it now, do not ask again (no reply means go ahead for classes a and b)',
    marker: 'planner ledger: task-proposed not settled or dropped',
    owner: 'planner',
    limit: { kind: 'proposal' },
    outcome: 'report',
    repairId: null,
    read: readUnfiledTasks,
  },
];

export interface ResolvedLimit {
  seconds: number;
  /** Where the value was read from. */
  source: string;
}

function boardConfigMinutes(boardDir: string, key: string): number | undefined {
  try {
    if (!existsSync(configPath(boardDir))) return undefined;
    const v = (JSON.parse(readFileSync(configPath(boardDir), 'utf8')) as Record<string, unknown>)[
      key
    ];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
  } catch {
    return undefined;
  }
}

function boardMinutes(ctx: WatchdogContext, key: string, fallback: number): ResolvedLimit {
  const set = boardConfigMinutes(ctx.boardDir, key);
  return set === undefined
    ? { seconds: fallback * 60, source: `code default (${key})` }
    : { seconds: set * 60, source: `board config.json ${key}` };
}

/** The limit in force for a row, with the place it was read from. */
export function resolveLimit(row: HandoffRow, ctx: WatchdogContext): ResolvedLimit {
  switch (row.limit.kind) {
    case 'drain-stall':
      return boardMinutes(ctx, 'stallAfterMinutes', DEFAULT_DRAIN_STALL_MINUTES);
    case 'stuck-pr':
      return boardMinutes(ctx, 'stuckAfterMinutes', DEFAULT_STUCK_AFTER_MINUTES);
    case 'pr-aging':
      return { seconds: AGING_WINDOW_MS / 1000, source: 'code constant (AGING_WINDOW_MS)' };
    case 'host-tick':
      return { seconds: MACHINE_LIMIT_SECONDS, source: 'code constant (three host ticks)' };
    case 'worktree-removal': {
      const ms = ctx.config.hierarchy.worktrees.noPrGraceMs;
      return {
        seconds: ms / 1000,
        source:
          ms === WORKTREE_SWEEP_DEFAULTS.noPrGraceMs
            ? 'code default (hierarchy.worktrees.noPrGraceMs)'
            : '.ai-sdlc/pr-lifecycle.yaml hierarchy.worktrees.noPrGraceMs',
      };
    }
    case 'disk':
      return { seconds: 0, source: 'code constants (DISK_LIMITS): a crossed size is the gap' };
    case 'raised':
      return {
        seconds: 0,
        source: 'code constants (HOST_WARNING_THRESHOLDS): a warning is the gap',
      };
    case 'proposal':
      return { seconds: PROPOSAL_LIMIT_SECONDS, source: 'code constant (PROPOSAL_LIMIT_SECONDS)' };
    case 'run-count':
      return {
        seconds: 0,
        source: `code constant (${STAGED_TRIAL_STALL_RUNS} runs without a finalized verdict)`,
      };
    case 'machine':
    case 'person':
    case 'research': {
      const override = (WATCHDOG_OVERRIDABLE_ROWS as readonly string[]).includes(row.id)
        ? ctx.config.watchdog.limitSeconds[row.id]
        : undefined;
      if (override !== undefined) {
        return {
          seconds: override,
          source: `.ai-sdlc/pr-lifecycle.yaml watchdog.limitSeconds.${row.id}`,
        };
      }
      if (row.limit.kind === 'research') {
        return { seconds: RESEARCH_LIMIT_SECONDS, source: 'code default (research not started)' };
      }
      return row.limit.kind === 'machine'
        ? { seconds: MACHINE_LIMIT_SECONDS, source: 'code default (three missed ticks)' }
        : { seconds: PERSON_LIMIT_SECONDS, source: 'code default (waits on a person)' };
    }
  }
}
