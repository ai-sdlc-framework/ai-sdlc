/**
 * `cli-hierarchy orient --role planner` (AISDLC-1546): the planner's whole orientation in one
 * budgeted call. It shows what needs the planner now (held-for-planner PRs, unhealthy parts, open
 * design decisions) and counts the rest. Nothing that `handoff read` prints (the roster table, the
 * board lists, pending asks) is repeated beyond one count line each.
 *
 * Sections have a priority. Past {@link ORIENT_BUDGET_CHARS} the lowest-priority sections lose
 * their trailing lines and a note says which; a held-for-planner line or an unread notice is never
 * dropped.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { formatBudget } from './budget.js';
import { formatSchedulerStatus } from './reconcile-scheduler.js';
import { formatModuleHealth } from './module-health.js';
import { formatWebhookForeign, formatWebhookStatus } from './webhook.js';
import type { StatusResult } from './status.js';
import type { BriefProgress } from './brief-status.js';
import type { PrRow } from './pr-rows.js';
import type { FailedTaskErrors } from '../telemetry/task-errors.js';

/** Output ceiling in characters (about 2k tokens). */
export const ORIENT_BUDGET_CHARS = 8000;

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

/** One free-text answer waiting for a proposal (AISDLC-1663). */
export interface OrientProposal {
  decisionId: string;
  requestedAt: string;
}

/** One proposed task that is neither filed nor dropped (AISDLC-1774). */
export interface OrientUnfiled {
  ref: string;
  title: string;
  ageMs: number;
}

/** Proposed tasks the orientation names; the rest are counted. */
export const ORIENT_UNFILED_SHOWN = 10;
const UNFILED_LIST_COMMAND = 'cli-hierarchy handoff read --role planner --full';

/**
 * The notices the dispatch module keeps for these recipients and has not sent (AISDLC-1969): the
 * information that waits for a notice that needs action, and anything held behind an unreceipted
 * message, already folded to the newest line of each state. A missing or unreadable box contributes
 * nothing.
 */
export function readWaitingNotices(boardDir: string, recipients: Iterable<string>): string[] {
  let boxes: Record<string, { pending?: Array<{ text?: unknown }> } | undefined>;
  try {
    boxes = JSON.parse(readFileSync(path.join(boardDir, 'handoff', 'notices.json'), 'utf8'));
  } catch {
    return [];
  }
  return [...new Set(recipients)].flatMap((name) =>
    (boxes?.[name]?.pending ?? []).flatMap((i) => (typeof i?.text === 'string' ? [i.text] : [])),
  );
}

/** One open research request (AISDLC-1662). */
export interface OrientResearch {
  decisionId: string;
  status: string;
  requestedAt: string;
  session?: string;
  note?: string;
}

export interface OrientInput {
  status: StatusResult;
  /** One row per open PR (merge refusal text already folded into `reason`). */
  prs: PrRow[];
  /** Every decision not yet settled. */
  decisions: OrientDecision[];
  /** `N delivered, none reviewed`, or null. */
  digestLine: string | null;
  briefs: BriefProgress[];
  /** Research requests still open, oldest first. */
  research?: OrientResearch[];
  /** Free-text answers waiting for a proposal, oldest first. */
  proposals?: OrientProposal[];
  /** Proposed tasks not yet filed or dropped, oldest first (AISDLC-1774). */
  unfiled?: OrientUnfiled[];
  /** Failed tasks on the board with their last errors (AISDLC-1695). */
  failures?: FailedTaskErrors[];
  /** Unread planner-tier notices, oldest first (AISDLC-1753). */
  notices?: Array<{ at: string; text: string }>;
  /** Kept notices of the planner not yet sent, from {@link readWaitingNotices} (AISDLC-1969). */
  waiting?: string[];
  /** The line of {@link roleWarningLine}; absent or null for a normal planner session. */
  roleWarning?: string | null;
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

/**
 * The line for a session that runs the planner command without being the planner (AISDLC-1773), or
 * null. `envRole` is `AI_SDLC_HIERARCHY_ROLE`; `rosterRole` is the role of the roster entry this
 * session resolves to, or null when it has none. It informs only: a session without the role is
 * allowed.
 */
export function roleWarningLine(
  envRole: string | undefined,
  rosterRole: string | null,
): string | null {
  const causes: string[] = [];
  if (!envRole) causes.push('AI_SDLC_HIERARCHY_ROLE is not set');
  else if (envRole !== 'planner') {
    causes.push(`AI_SDLC_HIERARCHY_ROLE is '${clip(envRole, 40)}', not 'planner'`);
  }
  if (rosterRole !== 'planner') causes.push('the roster has no planner entry for this session');
  if (causes.length === 0) return null;
  return `no planner role: ${causes.join('; ')}; planner role rules or automatic answers may not apply (start the planner with \`cli-hierarchy up\`)`;
}

function truncationNote(sec: Section, omitted: number): string {
  return `truncated: ${sec.name} (${omitted} line(s) omitted; run \`${sec.more}\`)`;
}

/** Wait time as `Nm` or `NhMm`. */
function formatWait(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h${min % 60}m`;
}

function formatAge(ms: number): string {
  const hours = Math.max(0, Math.floor(ms / 3_600_000));
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function countBy<T>(items: readonly T[], key: (t: T) => string): string {
  const m = new Map<string, number>();
  for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return [...m].map(([k, n]) => `${n} ${k}`).join(', ');
}

/** The unhealthy parts; a healthy one contributes nothing. */
export function healthLines(s: StatusResult): string[] {
  const out: string[] = [];
  // `off` is abnormal: a planner session only exists while the scheduler runs, so a missing
  // scheduler means nothing reconciles PRs or relaunches executors until it is restarted.
  if (s.scheduler.state === 'off' || s.scheduler.stalled || s.scheduler.code === 'old') {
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
    (s.webhook.state === 'up' && s.webhook.code === 'old') ||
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
  return out;
}

/** The orientation as sections, highest priority first (the first one is never cut). */
export function orientSections(input: OrientInput): { held: string[]; sections: Section[] } {
  const { status: s } = input;
  const held = [
    ...(input.roleWarning ? [input.roleWarning] : []),
    ...(s.routedToPlanner ?? []).map(
      (r) =>
        `held for planner: PR #${r.pr} waiting ${formatWait(r.waitMs)} (${clip(r.reason, 200)})`,
    ),
    ...(input.notices ?? []).map((n) => `unread notice since ${n.at}: ${n.text}`),
  ];
  const heldPrs = new Set((s.routedToPlanner ?? []).map((r) => r.pr));
  const board = s.board;
  const roster = s.rows.length
    ? `roster: ${s.rows.length} sessions (${countBy(s.rows, (r) => r.entry.role)})`
    : 'roster: no sessions';
  const summary = [
    roster,
    `board: ${board.queued} queued, ${board.inflight} inflight, ${board.done} done, ${board.failed} failed`,
  ];

  const health = healthLines(s);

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

  const waiting = input.waiting ?? [];
  const waitingLines =
    waiting.length === 0
      ? []
      : [
          `waiting notices: ${waiting.length}; kept and not sent yet`,
          ...waiting.map((t) => `  ${clip(t, 200)}`),
        ];

  const research = input.research ?? [];
  const researchLines =
    research.length === 0
      ? []
      : [
          `research requests: ${research.length} open; run the decision-rubric research step, mark it with \`cli-decisions research-request running|failed <id>\`, attach the ledger with \`cli-decisions evidence attach <id> <ledger>\``,
          ...research.map(
            (r) =>
              `  ${r.decisionId} ${r.status} since ${r.requestedAt}${r.session ? ` by ${r.session.replace(/[\r\n]+/g, ' ')}` : ''}${
                r.note ? `: ${clip(r.note, 100)}` : ''
              }`,
          ),
        ];

  const proposals = input.proposals ?? [];
  const proposalLines =
    proposals.length === 0
      ? []
      : [
          `answer proposals: ${proposals.length} waiting; read each with \`cli-decisions proposal show <id>\` and reply with \`cli-decisions proposal propose <id>\``,
          ...proposals.map((p) => `  ${p.decisionId} since ${p.requestedAt}`),
        ];

  const unfiled = input.unfiled ?? [];
  const unfiledRest = unfiled.length - ORIENT_UNFILED_SHOWN;
  const unfiledLines =
    unfiled.length === 0
      ? []
      : [
          `unfiled tasks: ${unfiled.length} open; file, timebox or drop each`,
          ...unfiled
            .slice(0, ORIENT_UNFILED_SHOWN)
            .map((u) => `  ${clip(u.ref, 60)} age ${formatAge(u.ageMs)}: ${clip(u.title, 100)}`),
          ...(unfiledRest > 0
            ? [`  and ${unfiledRest} more: run \`${UNFILED_LIST_COMMAND}\``]
            : []),
        ];

  const outstanding = input.briefs.filter(
    (b) => b.error || b.total === 0 || b.done < b.total,
  ).length;
  const briefLines = [`briefs: ${outstanding} with work outstanding, ${input.briefs.length} total`];

  const failureLines = (input.failures ?? []).flatMap((f) => [
    `failed: ${f.taskId}`,
    ...f.lines.map((l) => `  ${l}`),
  ]);

  return {
    held,
    sections: [
      { name: 'summary', more: 'cli-hierarchy status', lines: summary },
      ...(health.length > 0
        ? [{ name: 'health', more: 'cli-hierarchy status', lines: health }]
        : []),
      ...(failureLines.length > 0
        ? [{ name: 'failed tasks', more: 'cli-logs --task <id>', lines: failureLines }]
        : []),
      ...(researchLines.length > 0
        ? [
            {
              name: 'research requests',
              more: 'cli-decisions list',
              lines: researchLines,
            },
          ]
        : []),
      ...(proposalLines.length > 0
        ? [{ name: 'answer proposals', more: 'cli-decisions list', lines: proposalLines }]
        : []),
      { name: 'open PRs', more: 'cli-hierarchy status', lines: prLines },
      {
        name: 'decisions',
        more: 'cli-decisions list --route design',
        lines: decisionLines,
      },
      ...(waitingLines.length > 0
        ? [
            {
              name: 'waiting notices',
              more: 'cat <board-dir>/handoff/notices.json',
              lines: waitingLines,
            },
          ]
        : []),
      ...(unfiledLines.length > 0
        ? [{ name: 'unfiled tasks', more: UNFILED_LIST_COMMAND, lines: unfiledLines }]
        : []),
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
 * The printed lines. The role warning, held-for-planner lines and unread notices come first and always
 * print; the sections after them print in priority order until the budget is used, the first one that does not fit is cut
 * and later ones are omitted, each named in a closing note.
 */
export function formatOrientation(
  input: OrientInput,
  budget: number = ORIENT_BUDGET_CHARS,
): string[] {
  const { held, sections } = orientSections(input);
  const out: string[] = [...held];
  let used = out.join('\n').length;
  // Room for a note on every section, sized for the largest possible omitted count, so the
  // ceiling holds whichever sections end up cut.
  const limit = budget - sections.reduce((n, sec) => n + truncationNote(sec, 99_999).length + 1, 0);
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
      notes.push(truncationNote(sec, omitted));
    }
  }
  return [...out, ...notes];
}
