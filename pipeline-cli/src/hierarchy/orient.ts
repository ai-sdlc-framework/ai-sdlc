/**
 * `cli-hierarchy orient --role planner` (AISDLC-1546): the planner's whole orientation in one
 * budgeted call. It shows what needs the planner now (held-for-planner PRs, unhealthy parts, open
 * design decisions) and counts the rest. Nothing that `handoff read` prints (the roster table, the
 * board lists, pending asks) is repeated beyond one count line each.
 *
 * Sections have a priority. Past {@link ORIENT_BUDGET_CHARS} the lowest-priority sections lose
 * their trailing lines and a note says which; a held-for-planner line is never dropped.
 */

import { formatBudget } from './budget.js';
import { formatSchedulerStatus } from './reconcile-scheduler.js';
import { formatModuleHealth } from './module-health.js';
import { formatWebhookForeign, formatWebhookStatus } from './webhook.js';
import { formatAge, type StatusResult } from './status.js';
import type { BriefProgress } from './brief-status.js';
import type { PrRow } from './pr-rows.js';

/** Output ceiling in characters (about 2k tokens). */
export const ORIENT_BUDGET_CHARS = 8000;

/** Characters kept free for the truncation notes. */
const NOTE_RESERVE = 400;

/** Owners whose PRs wait for a person; anything else is a lane working on it. */
const WAITING_OWNERS = new Set(['planner', 'operator', 'unowned']);

/** One open decision, reduced to what the orientation prints. */
export interface OrientDecision {
  id: string;
  lifecycle: string;
  summary: string;
  /** `design` or `operational`; absent counts as design. */
  tier?: string;
}

export interface OrientInput {
  status: StatusResult;
  nowMs: number;
  /** One row per open PR (merge refusal text already folded into `reason`). */
  prs: PrRow[];
  /** Every decision not yet settled. */
  decisions: OrientDecision[];
  /** `N delivered, none reviewed`, or null. */
  digestLine: string | null;
  briefs: BriefProgress[];
}

interface Section {
  name: string;
  /** Pointer printed when lines are cut. */
  more: string;
  lines: string[];
}

/** A PR row the planner has to look at: waiting on a person, failed, or refused. */
export function prNeedsAction(r: PrRow): boolean {
  return WAITING_OWNERS.has(r.owner) || /failed/.test(r.action) || /merge refused/.test(r.reason);
}

function clip(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 3)}...` : one;
}

function countBy<T>(items: readonly T[], key: (t: T) => string): string {
  const m = new Map<string, number>();
  for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return [...m].map(([k, n]) => `${n} ${k}`).join(', ');
}

/** The unhealthy parts; a healthy one contributes nothing. */
export function healthLines(s: StatusResult, nowMs: number): string[] {
  const out: string[] = [];
  if (s.scheduler.state === 'off' || s.scheduler.stalled) {
    out.push(formatSchedulerStatus(s.scheduler));
  }
  for (const r of s.rows) {
    if (r.entry.role === 'operator-dispatch' && r.module.state !== 'loaded') {
      out.push(`dispatch module ${r.entry.name}: ${formatModuleHealth(r.module)}`);
    }
  }
  const wh = s.webhookHealth;
  if (
    (wh && wh.class !== 'healthy') ||
    (s.webhook.state !== 'up' &&
      (s.webhook.reason === 'port collision' || s.webhook.reason === 'foreign listener'))
  ) {
    out.push(formatWebhookStatus(s.webhook, wh), ...formatWebhookForeign(wh));
  }
  if (s.hold) out.push(`HOLD by ${s.hold.by || 'unknown'}: ${clip(s.hold.reason, 200)}`);
  if (s.budget && (s.budget.floorActive || s.budget.sevenDay?.exhaustsAt || s.budget.overridden)) {
    out.push(formatBudget(s.budget));
  }
  if (s.modelFallback) out.push(s.modelFallback);
  for (const r of s.rows) {
    if (r.finishedNotStopped) {
      out.push(
        `executor ${r.entry.name} finished task ${r.entry.taskId ?? r.inflightTask ?? '?'} and was not stopped${
          r.downFailure
            ? ` (down failing x${r.downFailure.count}: ${clip(r.downFailure.reason, 120)})`
            : ''
        }`,
      );
    }
  }
  if (s.drainStall) {
    out.push(`drain-stall: stage ${s.drainStall.stage}, ${s.drainStall.eligible} eligible queued`);
  }
  for (const st of s.stuck ?? []) {
    out.push(`stuck: PR #${st.pr} (${st.taskId}) ${st.cause}, age ${st.ageMinutes}m`);
  }
  out.push(...(s.kpiBreaches ?? []));
  void nowMs;
  return out;
}

/** The orientation as sections, highest priority first (the first one is never cut). */
export function orientSections(input: OrientInput): { held: string[]; sections: Section[] } {
  const { status: s, nowMs } = input;
  const held = (s.routedToPlanner ?? []).map(
    (r) =>
      `held for planner: PR #${r.pr} waiting ${formatAge(new Date(0).toISOString(), r.waitMs)} (${r.reason})`,
  );
  const heldPrs = new Set((s.routedToPlanner ?? []).map((r) => r.pr));
  const board = s.board;
  const roster = s.rows.length
    ? `roster: ${s.rows.length} sessions (${countBy(s.rows, (r) => r.entry.role)})`
    : 'roster: no sessions';
  const summary = [
    roster,
    `board: ${board.queued} queued, ${board.inflight} inflight, ${board.done} done, ${board.failed} failed`,
  ];

  const health = healthLines(s, nowMs);

  const needing = input.prs.filter((r) => prNeedsAction(r) && !heldPrs.has(r.pr));
  const prLines = [
    `open PRs: ${input.prs.length}, ${needing.length + heldPrs.size} need action`,
    ...needing.map(
      (r) =>
        `  #${r.pr} ${r.lane}, action ${clip(r.action, 60)}, owner ${r.owner}: ${clip(r.reason, 120)}`,
    ),
  ];

  const design = input.decisions.filter((d) => (d.tier ?? 'design') === 'design');
  const decisionLines = [
    `decisions: ${input.decisions.length} open, ${design.length} design`,
    ...design.map((d) => `  ${d.id} ${d.lifecycle}: ${clip(d.summary, 100)}`),
  ];

  const outstanding = input.briefs.filter(
    (b) => b.error || b.total === 0 || b.done < b.total,
  ).length;
  const briefLines = [`briefs: ${outstanding} with work outstanding, ${input.briefs.length} total`];

  return {
    held,
    sections: [
      { name: 'summary', more: 'cli-hierarchy status', lines: summary },
      ...(health.length > 0
        ? [{ name: 'health', more: 'cli-hierarchy status', lines: health }]
        : []),
      { name: 'open PRs', more: 'cli-hierarchy status', lines: prLines },
      {
        name: 'decisions',
        more: 'cli-decisions list --route design',
        lines: decisionLines,
      },
      ...(input.digestLine
        ? [
            {
              name: 'digest',
              more: 'cli-decisions operator-digest',
              lines: [`digest: ${input.digestLine}`],
            },
          ]
        : []),
      { name: 'briefs', more: 'cli-hierarchy brief-status', lines: briefLines },
    ],
  };
}

/**
 * The printed lines. Held-for-planner lines come first and always print; the sections after
 * them print in priority order until the budget is used, the first one that does not fit is cut
 * and later ones are omitted, each named in a closing note.
 */
export function formatOrientation(
  input: OrientInput,
  budget: number = ORIENT_BUDGET_CHARS,
): string[] {
  const { held, sections } = orientSections(input);
  const out: string[] = [...held];
  let used = out.join('\n').length;
  const limit = budget - NOTE_RESERVE;
  const notes: string[] = [];
  let full = false;
  for (const sec of sections) {
    const kept: string[] = [];
    let omitted = 0;
    for (const line of sec.lines) {
      const cost = line.length + 1;
      if (!full && used + cost <= limit) {
        kept.push(line);
        used += cost;
      } else {
        full = true;
        omitted++;
      }
    }
    out.push(...kept);
    if (omitted > 0) {
      notes.push(`truncated: ${sec.name} (${omitted} line(s) omitted; run \`${sec.more}\`)`);
    }
  }
  return [...out, ...notes];
}
