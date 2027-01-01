/**
 * `cli-decisions` — RFC-0035 Decision Catalog CLI (Phase 1).
 *
 * Subcommands:
 *   list                 — enumerate decisions projected from the event log
 *   show <id>            — render one decision with full event history
 *   add                  — author a new Decision (interactive or via flags)
 *   open-rfc-questions   — record the unrecorded open questions of an RFC (AISDLC-1700)
 *   import <path>        — record historical decisions from a JSON batch (AISDLC-1491)
 *   withdraw <id>        — close a moot decision with a reason and an actor (AISDLC-1501)
 *   kpi-ack <id>         — record the cause and mitigations of a KPI breach episode (AISDLC-1533)
 *   kpi-mitigate <id>    — record a mitigation action on a KPI episode (AISDLC-1534)
 *   kpi-request <id>     — ask the planner to split, re-prioritise or pause (AISDLC-1534)
 *   evidence check|hash  — validate a decision evidence ledger / hash its draft (AISDLC-1451)
 *   evidence facts       — generate facts and their ledger entries from their sources (AISDLC-1752)
 *
 * Storage: `.ai-sdlc/_decisions/events/` (one file per event; legacy events.jsonl still read).
 *
 * Feature flag: `AI_SDLC_DECISION_CATALOG`. **Default-ON since AISDLC-392**
 * (operator promotion 2026-05-22). To opt out, set the var to
 * `off`/`0`/`false`/`no`/`disabled` (case-insensitive). When opted out the
 * CLI degrades open: read subcommands (`list`, `show`) return empty results
 * with an explanatory note on stderr instead of erroring; the mutating
 * `add` subcommand refuses with a clear message + exit 1.
 *
 * @module cli/decisions
 */

import type { DecisionEvent } from '../decisions/decision-record.js';
import {
  answerAuthority,
  scribeSuffix,
  supersedeRefusal,
  verifiedAuthority,
} from '../decisions/answer-authority.js';
import { awaitsRealOptions, validateDecisionEvent } from '../decisions/decision-record.js';
import {
  ImportRefusal,
  importedRecords,
  parseImportItems,
  planHistoricalImport,
  type ImportPlan,
} from '../decisions/historical-import.js';
import { KPI_CAUSES, kpiCauseProblem } from '../kpi/causes.js';
import {
  MITIGATION_ACTIONS,
  PLANNER_REQUESTS,
  recordMitigationAction,
  recordPlannerRequest,
  rerunFailedCheck,
} from '../kpi/mitigations.js';
import { resolveCatalogRoot, resolveWriteRoot } from '../decisions/catalog-root.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join as joinPath, relative } from 'node:path';
import { createInterface, type Interface as ReadlineInterface } from 'node:readline';
import yargs, { type Argv } from 'yargs';
import { hideBin } from 'yargs/helpers';

import type { AggregateCorpusResult } from '../decisions/corpus-aggregator.js';
import {
  makeAutoExpiredEvent,
  makeDecisionOpenedEvent,
  makeOperatorAnsweredEvent,
  makeSupersededEvent,
  makeDecisionWithdrawnEvent,
  makeKpiAcknowledgedEvent,
  makeTimeboxExtendedEvent,
  resolveEventLogPath,
} from '../decisions/event-log.js';
import {
  ESCALATION_ROUTES,
  DECISION_PRIORITIES,
  DECISION_SOURCES,
  type EscalationRoute,
  type Decision,
  type DecisionOption,
  type DecisionPriority,
  type DecisionSource,
} from '../decisions/decision-record.js';
import {
  buildDecisionSupportView,
  buildSubDecisionGraph,
  renderDecisionSupportSurface,
  renderSubDecisionGraphHtml,
  renderSubDecisionGraphMermaid,
  type DecisionSupportView,
} from '../decisions/decision-support-surface.js';
import {
  computeTimeboxExpiresAt,
  hoursToIsoDuration,
  msRemainingUntil,
  parseTimebox,
  TIMEBOX_CATEGORICAL_ALIASES,
} from '../decisions/timebox.js';
import {
  decisionCatalogDisabledMessage,
  isDecisionCatalogEnabled,
} from '../decisions/feature-flag.js';
import {
  filterExpiredDecisions,
  isDecisionTimeboxExpired,
  listDecisions,
  isClosedLifecycle,
  projectDecision,
  isUnattributedFallbackAnswer,
  rankDecisions,
  sortDecisionsByTimeboxUrgency,
  isLogOnlyAlarm,
} from '../decisions/projection.js';
import {
  isNotebookSummariesEnabled,
  notebookSummariesDisabledMessage,
  readNotebookSummary,
} from '../decisions/notebook-summary.js';
import {
  readResearchArtifacts,
  resolveResearchSubagentThreshold,
  shouldInvokeResearchSubagent,
} from '../decisions/research-subagent.js';
import type { PendingExemplar } from '../decisions/pending-exemplars.js';
import {
  checkGovernanceFallback,
  deriveGovernanceChange,
  detectGovernanceSurfaces,
  fallbackWeakensControl,
  type GovernanceChange,
} from '../decisions/governance-fallback.js';
import {
  migrateLegacyEventLog,
  readDecisionEvents,
  formatSkippedFile,
  skippedFilesNaming,
  resolveEventsDir,
} from '../decisions/event-log.js';
import {
  boundStructure,
  checkEvidenceLedger,
  draftSha256,
  formatEvidenceRefusal,
  checkLedgerText,
  loadAndCheckLedger,
  recordIdFromLedgerPath,
  recordOptionsOf,
} from '../decisions/evidence-ledger.js';
import type { StructureView } from '../decisions/structure-view.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board-dir.js';
import type { ResearchWrite } from '../decisions/research-request.js';
import type { ProposalWrite } from '../decisions/proposal-request.js';
import { createSystemRunner } from '../hierarchy/system-runner.js';
import type { CommandRunner } from '../hierarchy/types.js';
import {
  defaultRouteForScope,
  isClassCScope,
  parseExpectation,
  precheckPrState,
} from '../decisions/escalation-precheck.js';

import type { ChainDeps } from '../decisions/escalation-chain.js';

import {
  AnswerRefused,
  attributionRefusal,
  checkPassingLedger,
  decisionLedgerRel,
  fail,
  storeLedgerLocally,
  readDraft,
  ledgerWithDraft,
  readStructure,
  type RecordScope,
} from './decisions-ledger.js';

// ── Output helpers ────────────────────────────────────────────────────────────

function emit(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

function emitText(text: string): void {
  process.stdout.write(text.endsWith('\n') ? text : text + '\n');
}

function warnToStderr(message: string): void {
  process.stderr.write(`${message}\n`);
}

/** Exit code of `escalate`: the requested one, and non-zero whenever the task was parked. */
function effectiveExitCode(requested: unknown, park: boolean): number {
  const code = typeof requested === 'number' ? requested : 0;
  return park && code === 0 ? 1 : code;
}

function requireAnswerAttribution(by: unknown, rationale: unknown): void {
  const refusal = attributionRefusal(by, rationale);
  if (refusal !== null) fail(refusal);
}

const STRUCTURE_DESCRIBE =
  'AISDLC-1744 — path of the structure.json of the draft (links, option effects, undo cost); stored in the ledger. Needs --draft, which its quotes are checked against.';

function requirePassingLedger(
  what: string,
  ledgerPath: string,
  repoRoot: string,
  record: RecordScope,
): string {
  try {
    return checkPassingLedger(what, ledgerPath, repoRoot, record);
  } catch (e) {
    if (e instanceof AnswerRefused) return fail(e.message);
    throw e;
  }
}

// ── Library seams (RFC-0066 phase 1; AISDLC-1555) ─────────────────────────────

/** Largest page a caller can ask for; larger limits are clamped, not honoured. */
export const DECISION_PAGE_MAX_LIMIT = 100;
export const DECISION_PAGE_DEFAULT_LIMIT = 25;

export interface DecisionPage {
  items: Decision[];
  /** Every decision the `state` filter admits (all of them without one), before paging. */
  total: number;
  /** Pass back as `cursor` for the next page; null on the last page. */
  nextCursor: string | null;
  skipped: number;
}

/** Settled decisions: last change first, then the highest id number. */
function byLastChange(a: Decision, b: Decision): number {
  return (
    Date.parse(b.metadata.updated) - Date.parse(a.metadata.updated) ||
    b.metadata.id.localeCompare(a.metadata.id, 'en', { numeric: true })
  );
}

/**
 * One page of decisions: those still waiting for an answer first (ranked as
 * `rankDecisions` orders them), settled ones after, most recently changed first
 * (AISDLC-1764). The cursor is an opaque offset.
 * `state` keeps only one of the two halves; `total` and the cursor then follow it.
 */
export function listDecisionsPage(opts: {
  projectRoot: string;
  limit?: number;
  cursor?: string;
  state?: 'open' | 'closed';
}): DecisionPage {
  const { decisions, skipped } = listDecisions({ workDir: opts.projectRoot });
  const open = decisions.filter((d) => !isClosedLifecycle(d.status.lifecycle));
  const settled = decisions.filter((d) => isClosedLifecycle(d.status.lifecycle));
  const ordered = [
    ...(opts.state === 'closed' ? [] : rankDecisions(open)),
    ...(opts.state === 'open' ? [] : settled.sort(byLastChange)),
  ];
  const requested =
    opts.limit !== undefined && Number.isFinite(opts.limit)
      ? Math.floor(opts.limit)
      : DECISION_PAGE_DEFAULT_LIMIT;
  const limit = Math.min(Math.max(requested, 1), DECISION_PAGE_MAX_LIMIT);
  const parsed = opts.cursor === undefined ? 0 : Number(opts.cursor);
  const start = Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
  const end = start + limit;
  return {
    items: ordered.slice(start, end),
    total: ordered.length,
    nextCursor: end < ordered.length ? String(end) : null,
    skipped,
  };
}

export type ShowDecisionResult =
  | {
      found: true;
      decision: Decision;
      options: Decision['spec']['options'];
      recommendedOptionId?: string;
      /** Absolute path of the recorded evidence ledger, when one exists. */
      ledgerPath?: string;
    }
  | { found: false; decisionId: string };

/** One decision with its options, recommended option and recorded ledger path. */
export function showDecision(opts: {
  projectRoot: string;
  decisionId: string;
}): ShowDecisionResult {
  const decision = projectDecision(opts.decisionId, { workDir: opts.projectRoot });
  if (decision === null) return { found: false, decisionId: opts.decisionId };
  const ledger = joinPath(opts.projectRoot, decisionLedgerRel(opts.decisionId));
  const recommended = decision.spec.recommendedOptionId;
  return {
    found: true,
    decision,
    options: decision.spec.options,
    ...(recommended !== undefined ? { recommendedOptionId: recommended } : {}),
    ...(existsSync(ledger) ? { ledgerPath: ledger } : {}),
  };
}

/** One checked claim of an evidence ledger, as the read serves it. */
export interface EvidenceClaim {
  id: string;
  kind: string;
  claim: string;
  /** What the claim rests on: the source of a fact, or what a dependency needs. */
  source: unknown;
  /** `passed` when the checker found nothing wrong with the entry, else `failed`. */
  result: 'passed' | 'failed';
  /** Why the entry failed, when it did. */
  failure?: string;
  /** An assumption entry: what would show it wrong (cut at {@link MAX_FALSIFIED_BY}). */
  falsifiedBy?: string;
  /** An assumption entry: the ids of the entries it rests on (at most {@link MAX_RESTS_ON}). */
  restsOn?: string[];
}

/** The longest `falsifiedBy` text the read serves. */
export const MAX_FALSIFIED_BY = 1000;
/** The most `restsOn` ids per claim the read serves. */
export const MAX_RESTS_ON = 50;
/** The longest draft text the read serves (AISDLC-1664). */
export const MAX_DRAFT_TEXT = 20_000;

export type DecisionEvidenceResult =
  | {
      status: 'ledger';
      decisionId: string;
      /** The overall check result: true when every entry passed. */
      ok: boolean;
      researchedBy?: string;
      researchedAt?: string;
      claims: EvidenceClaim[];
      failures: { entry: string; reason: string }[];
      /** The stored draft the research covered, or null when none is stored (AISDLC-1664). */
      draft: string | null;
      /** The `structure` block, cut to the read's limits, when the ledger has one (AISDLC-1745). */
      structure?: StructureView;
    }
  | { status: 'no-ledger'; decisionId: string; draft: null }
  | { status: 'malformed'; decisionId: string; message: string; draft: null };

const DECISION_ID_RE = /^DEC-\d{4,}$/;

/**
 * The parsed content of a decision's evidence ledger with its check result (RFC-0066). A decision
 * with no ledger is `no-ledger`; an unreadable or unparsable one is `malformed`, naming the
 * decision. Reads one file under the project root and writes nothing.
 */
export function showDecisionEvidence(opts: {
  projectRoot: string;
  decisionId: string;
}): DecisionEvidenceResult {
  const { decisionId } = opts;
  if (!DECISION_ID_RE.test(decisionId)) return { status: 'no-ledger', decisionId, draft: null };
  const file = joinPath(opts.projectRoot, decisionLedgerRel(decisionId));
  if (!existsSync(file)) return { status: 'no-ledger', decisionId, draft: null };
  let text: string;
  let parsed: unknown;
  try {
    text = readFileSync(file, 'utf8');
    parsed = JSON.parse(text);
  } catch (e) {
    return {
      status: 'malformed',
      decisionId,
      message: `evidence ledger of ${decisionId} cannot be read: ${(e as Error).message}`,
      draft: null,
    };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      status: 'malformed',
      decisionId,
      message: `evidence ledger of ${decisionId} is not a JSON object`,
      draft: null,
    };
  }
  const ledger = parsed as Record<string, unknown>;
  const checked = checkLedgerText(text, { repoRoot: opts.projectRoot, recordId: decisionId });
  const structure = boundStructure(ledger.structure);
  const failureOf = new Map<string, string>();
  for (const f of checked.failures) if (!failureOf.has(f.entry)) failureOf.set(f.entry, f.reason);
  const entries = Array.isArray(ledger.entries) ? ledger.entries : [];
  const claims = entries.map((raw, i): EvidenceClaim => {
    const e = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    const id = typeof e.id === 'string' && e.id.length > 0 ? e.id : `#${i + 1}`;
    const failure = failureOf.get(id);
    return {
      id,
      kind: typeof e.kind === 'string' ? e.kind : '',
      claim: typeof e.claim === 'string' ? e.claim : '',
      source: e.source ?? e.what ?? null,
      result: failure === undefined ? 'passed' : 'failed',
      ...(failure !== undefined ? { failure } : {}),
      ...(typeof e.falsifiedBy === 'string' && e.falsifiedBy.length > 0
        ? { falsifiedBy: e.falsifiedBy.slice(0, MAX_FALSIFIED_BY) }
        : {}),
      ...(Array.isArray(e.restsOn)
        ? {
            restsOn: e.restsOn
              .filter((r): r is string => typeof r === 'string')
              .slice(0, MAX_RESTS_ON),
          }
        : {}),
    };
  });
  return {
    status: 'ledger',
    decisionId,
    ok: checked.ok,
    ...(typeof ledger.researchedBy === 'string' ? { researchedBy: ledger.researchedBy } : {}),
    ...(typeof ledger.researchedAt === 'string' ? { researchedAt: ledger.researchedAt } : {}),
    claims,
    failures: checked.failures,
    draft:
      typeof ledger.draft === 'string' && draftSha256(ledger.draft) === ledger.draftSha256
        ? ledger.draft.slice(0, MAX_DRAFT_TEXT)
        : null,
    ...(structure ? { structure } : {}),
  };
}

// ── Interactive prompt helper ────────────────────────────────────────────────

/**
 * Tiny readline wrapper. Kept inline (no third-party dep) because the
 * prompt surface is small and the project's runtime-dep policy is "ship
 * only when there's a clear payoff". Returns the trimmed answer; "" when
 * the user just hit return.
 */
async function prompt(rl: ReadlineInterface, question: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(question, (answer) => resolve(answer.trim()));
  });
}

// ── Render helpers (text mode) ───────────────────────────────────────────────

/**
 * Compact human-readable timebox-remaining badge: `4h`, `1d 12h`, `-2h`
 * (negative = expired by). Returns the empty string when the decision has
 * no timebox so untimeboxed rows render as empty cells (and the column
 * itself disappears when nothing in the set has a timebox).
 */
function formatTimeboxBadge(decision: Decision, now: Date = new Date()): string {
  const ms = msRemainingUntil(decision.status.timeboxExpiresAt, now);
  if (ms === null) return '';
  const abs = Math.abs(ms);
  const days = Math.floor(abs / 86_400_000);
  const hours = Math.floor((abs % 86_400_000) / 3_600_000);
  const mins = Math.floor((abs % 3_600_000) / 60_000);
  const sign = ms < 0 ? '-' : '';
  if (days > 0) return `${sign}${days}d ${hours}h`;
  if (hours > 0) return `${sign}${hours}h ${mins}m`;
  return `${sign}${mins}m`;
}

function renderListTable(decisions: Decision[], notResearched: Set<string>): string {
  if (decisions.length === 0) return '(no decisions in the catalog)\n';
  const anyTimebox = decisions.some((d) => Boolean(d.status.timeboxExpiresAt));
  const headers = anyTimebox
    ? (['id', 'lifecycle', 'source', 'created', 'timebox', 'summary'] as const)
    : (['id', 'lifecycle', 'source', 'created', 'summary'] as const);
  const now = new Date();
  const rows = decisions.map((d) => {
    const base = [
      d.metadata.id,
      d.status.lifecycle === 'superseded' && d.status.supersededBy
        ? `superseded -> ${d.status.supersededBy}`
        : d.status.lifecycle,
      d.metadata.source,
      d.metadata.created.slice(0, 10),
    ];
    if (anyTimebox) base.push(formatTimeboxBadge(d, now));
    const mark = notResearched.has(d.metadata.id) ? '[not researched] ' : '';
    const summary =
      d.spec.summary.length > 60 ? d.spec.summary.slice(0, 57) + '...' : d.spec.summary;
    base.push(mark + summary);
    return base;
  });
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const fmt = (cells: string[]): string =>
    cells
      .map((c, i) => (c ?? '').padEnd(widths[i]))
      .join('  ')
      .trimEnd();
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  const lines = [fmt(headers as unknown as string[]), sep, ...rows.map(fmt)];
  return lines.join('\n') + '\n';
}

function renderPendingExemplarsTable(exemplars: PendingExemplar[]): string {
  if (exemplars.length === 0) return '(no pending exemplars)\n';
  const headers = ['id', 'task', 'pol', 'disposition', 'class', 'override', 'decision'] as const;
  const rows = exemplars.map((e) => [
    e.id.slice(0, 8),
    e.taskType,
    e.polarity,
    e.disposition,
    e.classification,
    e.operatorOverrideClassification ?? '',
    e.decisionId ?? '',
  ]);
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const fmt = (cells: string[]): string =>
    cells
      .map((c, i) => (c ?? '').padEnd(widths[i]))
      .join('  ')
      .trimEnd();
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  const lines = [fmt(headers as unknown as string[]), sep, ...rows.map(fmt)];
  return lines.join('\n') + '\n';
}

function renderShow(decision: Decision): string {
  const lines: string[] = [];
  lines.push(`${decision.metadata.id} — ${decision.spec.summary}`);
  lines.push(`  lifecycle:   ${decision.status.lifecycle}`);
  if (decision.status.lifecycle === 'superseded' && decision.status.supersededBy) {
    lines.push(`  superseded:  superseded -> ${decision.status.supersededBy}`);
  }
  if (decision.status.answeredOptionId) {
    lines.push(
      `  answer:      ${decision.status.answeredOptionId} by ${decision.status.answeredBy ?? 'unknown'}` +
        scribeSuffix(decision.status.answeredBy, decision.status.answeredRecordedBy) +
        (decision.status.answeredAt ? ` at ${decision.status.answeredAt}` : ''),
    );
    const was = decision.status.replacedAnswer;
    if (was) {
      lines.push(
        `  replaced:    this answer replaced ${was.optionId} by ${was.by ?? 'unknown'}` +
          (was.at ? ` at ${was.at}` : ''),
      );
    }
  }
  lines.push(`  source:      ${decision.metadata.source}`);
  lines.push(`  scope:       ${decision.metadata.scope}`);
  lines.push(`  created:     ${decision.metadata.created}`);
  lines.push(`  updated:     ${decision.metadata.updated}`);
  if (decision.spec.importedFrom) {
    const f = decision.spec.importedFrom;
    lines.push(`  imported:    ${f.file} ${f.ref} (on ${f.importedAt})`);
  }
  if (decision.spec.reversible !== undefined) {
    lines.push(`  reversible:  ${decision.spec.reversible}`);
  }
  if (decision.status.routing?.assignedActor) {
    lines.push(`  assignedTo:  ${decision.status.routing.assignedActor}`);
  }
  if (decision.status.capacity?.tier) {
    lines.push(`  tier:        ${decision.status.capacity.tier}`);
  }
  if (decision.status.deadline) {
    lines.push(`  deadline:    ${decision.status.deadline}`);
  }
  if (decision.spec.recommendedOptionId !== undefined) {
    lines.push(`  recommended: ${decision.spec.recommendedOptionId}`);
  }
  if (decision.spec.body) {
    lines.push('');
    lines.push('Body:');
    for (const ln of decision.spec.body.split('\n')) lines.push(`  ${ln}`);
  }
  lines.push('');
  lines.push('Options:');
  for (const opt of decision.spec.options) {
    const rec = opt.id === decision.spec.recommendedOptionId ? ' (recommended)' : '';
    lines.push(`  - ${opt.id}${rec}: ${opt.description}`);
    for (const c of opt.consequences ?? []) lines.push(`      • ${c}`);
    for (const sd of opt.subDecisions ?? []) lines.push(`      ↳ sub-decision: ${sd}`);
  }
  lines.push('');
  lines.push(
    `Event history (${decision.decisionLog.length} event${decision.decisionLog.length === 1 ? '' : 's'}):`,
  );
  for (const evt of decision.decisionLog) {
    const actor = typeof evt.by === 'string' && evt.by ? ` by ${evt.by}` : '';
    lines.push(`  - ${evt.ts}  ${evt.type}${actor}`);
  }
  return lines.join('\n') + '\n';
}

/**
 * Render the RFC-0035 Phase 6 (AISDLC-290) decision support surface for a
 * single decision. Composes `renderShow()` (audit-style summary + event log)
 * with the §8 support surface (problem / options / recommendation /
 * counter-arguments / sub-decision graph / Stage A-B-C provenance) so a
 * single `cli-decisions show <id>` invocation surfaces everything the
 * operator needs to act on the decision.
 *
 * AC#5 backward-compat: when a decision has no Stage B/C output yet (e.g.
 * Phase 1-style ad-hoc Decision that has only been opened), the support
 * surface renders the problem + options + (omitted recommendation /
 * counter-arguments / Stage B-C provenance / sub-decision graph) without
 * any "(missing)" markers — see `decision-support-surface.ts` for the
 * gating rules.
 */
function renderShowWithSupportSurface(decision: Decision): string {
  const audit = renderShow(decision);
  const supportSurface = renderDecisionSupportSurface(buildDecisionSupportView(decision));
  return `${audit}\n${supportSurface}`;
}

// ── Interactive `add` flow ───────────────────────────────────────────────────

interface AddInputs {
  summary: string;
  body?: string;
  source: DecisionSource;
  scope: string;
  reversible: boolean;
  options: DecisionOption[];
  assignedActor?: string;
  by?: string;
  /**
   * RFC-0035 AISDLC-447 — canonical ISO-8601 duration after categorical-alias
   * resolution (the original alias is dropped here; the audit lives in the
   * event log via the `by` field + ts). Undefined when no timebox supplied.
   */
  timebox?: string;
  /** AISDLC-463 — operator-authored categorical priority. */
  priority?: DecisionPriority;
  /** AISDLC-463 — operator-authored impact score [0,100]. */
  impactScore?: number;
  /** AISDLC-463 — autonomous-fallback option id (validated against options). */
  autonomousFallbackOptionId?: string;
  /** AISDLC-1447 — recommended option id (validated against options). */
  recommendedOptionId: string;
  /** AISDLC-1765 — why it is recommended. */
  recommendationReason: string;
  /** AISDLC-703 — governance-change tag (DEC-0053). */
  governanceChange?: GovernanceChange;
  /** AISDLC-463 — surfacing-context backlink. */
  contextRef?: string;
  /** AISDLC-873 — one-line standing rule. */
  standingRule?: string;
}

/**
 * AISDLC-703: derive the governance-change tag from the decision text, then apply
 * the weakening-fallback rule. Runs for both the flag and the interactive path.
 */
function finalizeGovernanceChange(inputs: AddInputs): void {
  const derived = deriveGovernanceChange(
    inputs.governanceChange,
    detectGovernanceSurfaces(inputs.scope, inputs.contextRef, inputs.body),
  );
  if (derived !== undefined) inputs.governanceChange = derived;
  const governanceError = checkGovernanceFallback(
    inputs.governanceChange,
    inputs.options.map((o) => o.id),
    inputs.autonomousFallbackOptionId,
  );
  if (governanceError) throw new Error(governanceError);
}

async function gatherAddInputsInteractive(): Promise<AddInputs> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    process.stderr.write('Author a new Decision (Ctrl-C to abort).\n\n');

    let summary = '';
    while (!summary) {
      summary = await prompt(rl, 'Summary (one line): ');
      if (!summary) process.stderr.write('  (required)\n');
    }

    const sourceRaw =
      (await prompt(rl, `Source [${DECISION_SOURCES.join('|')}] (default ad-hoc): `)) || 'ad-hoc';
    if (!DECISION_SOURCES.includes(sourceRaw as DecisionSource)) {
      throw new Error(`invalid source: ${sourceRaw}`);
    }
    const source = sourceRaw as DecisionSource;

    let scope = '';
    while (!scope) {
      scope = await prompt(rl, "Scope (e.g. 'rfc:RFC-0035', 'issue:AISDLC-285', 'workspace'): ");
      if (!scope) process.stderr.write('  (required)\n');
    }

    const reversibleRaw = await prompt(rl, 'Reversible? [Y/n]: ');
    const reversible = reversibleRaw.toLowerCase() !== 'n';

    const body =
      (await prompt(rl, 'Body (optional, single line; leave empty to skip): ')) || undefined;

    const assignedActor =
      (await prompt(rl, 'Assigned actor (optional, email/login): ')) || undefined;

    const by =
      (await prompt(rl, "Author 'by' field (optional, defaults to assigned actor): ")) || undefined;

    const aliasList = Object.keys(TIMEBOX_CATEGORICAL_ALIASES).join('|');
    const timeboxRaw = await prompt(
      rl,
      `Timebox (optional; ISO-8601 duration like PT4H/P1D/P7D or alias ${aliasList}): `,
    );
    let timebox: string | undefined;
    if (timeboxRaw) {
      try {
        timebox = parseTimebox(timeboxRaw).duration;
      } catch (err) {
        throw new Error((err as Error).message, { cause: err });
      }
    }

    process.stderr.write('\nNow enter options. At least one is required.\n');
    process.stderr.write("Press return at the 'Option id' prompt to finish.\n\n");

    const options: DecisionOption[] = [];
    while (true) {
      const idx = options.length + 1;
      const id = await prompt(
        rl,
        `Option ${idx} — id (lowercase slug, e.g. 'opt-a') [blank to finish]: `,
      );
      if (!id) {
        if (options.length === 0) {
          process.stderr.write('  (at least one option is required)\n');
          continue;
        }
        break;
      }
      const description = await prompt(rl, `Option ${idx} — description: `);
      if (!description) {
        process.stderr.write('  (description required, retry this option)\n');
        continue;
      }
      const consequencesRaw = await prompt(
        rl,
        `Option ${idx} — consequences (semicolon-separated; blank=none): `,
      );
      const consequences = consequencesRaw
        ? consequencesRaw
            .split(';')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      const opt: DecisionOption = { id, description };
      if (consequences.length > 0) opt.consequences = consequences;
      options.push(opt);
    }

    const recommended = await prompt(
      rl,
      `Recommended option id (${options.map((o) => o.id).join('|')}): `,
    );
    const reason = await prompt(rl, 'Why that option: ');

    return {
      ...requireRecommendation(recommended, reason, options),
      summary,
      ...(body ? { body } : {}),
      source,
      scope,
      reversible,
      options,
      ...(assignedActor ? { assignedActor } : {}),
      ...(by ? { by } : {}),
      ...(timebox ? { timebox } : {}),
    };
  } finally {
    rl.close();
  }
}

const COUNTER_ARGUMENT_DESCRIBE =
  'AISDLC-1767 — the case against the --recommended option, shown next to the reason.';

/** A flag value trimmed; undefined when the flag is absent or blank. */
function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** Parse repeated `--option id:description` values; throws on the first bad one. */
function parseOptionSpecs(specs: string[]): DecisionOption[] {
  return specs.map((raw) => {
    const idx = raw.indexOf(':');
    if (idx <= 0) throw new Error(`--option must be 'id:description' (got: ${raw})`);
    const id = raw.slice(0, idx).trim();
    const description = raw.slice(idx + 1).trim();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
      throw new Error(`option id must be a lowercase slug (got: ${id})`);
    }
    if (!description) throw new Error(`option description is required (id=${id})`);
    return { id, description };
  });
}

/**
 * AISDLC-1765: the recommended option and the reason a new record must carry. Throws with the
 * missing or wrong flag named.
 */
function requireRecommendation(
  recommended: unknown,
  reason: unknown,
  options: DecisionOption[],
): { recommendedOptionId: string; recommendationReason: string } {
  const ids = options.map((o) => o.id).join(', ');
  const rec = typeof recommended === 'string' ? recommended.trim() : '';
  if (rec === '') {
    throw new Error(
      `--recommended <option-id> is required: name the option you recommend (${ids})`,
    );
  }
  if (!options.some((o) => o.id === rec)) {
    throw new Error(`--recommended "${rec}" must reference one of the declared option ids: ${ids}`);
  }
  const why = typeof reason === 'string' ? reason.trim() : '';
  if (why === '')
    throw new Error('--reason <text> is required: say why that option is recommended');
  return { recommendedOptionId: rec, recommendationReason: why };
}

function gatherAddInputsFromFlags(argv: Record<string, unknown>): AddInputs {
  const summary = String(argv.summary ?? '').trim();
  if (!summary)
    throw new Error('--summary is required (or omit all flags to enter interactive mode)');

  const sourceRaw = String(argv.source ?? 'ad-hoc');
  if (!DECISION_SOURCES.includes(sourceRaw as DecisionSource)) {
    throw new Error(`--source must be one of ${DECISION_SOURCES.join('|')}`);
  }
  const source = sourceRaw as DecisionSource;

  const scope = String(argv.scope ?? '').trim();
  if (!scope) throw new Error('--scope is required');

  const optionInputs = (argv.option as string[] | undefined) ?? [];
  if (optionInputs.length === 0) {
    throw new Error('at least one --option <id>:<description> is required');
  }
  const options = parseOptionSpecs(optionInputs);

  const reversible = argv.reversible !== false; // defaults to true
  const inputs = {
    summary,
    source,
    scope,
    reversible,
    options,
  } as AddInputs;
  if (typeof argv.body === 'string' && argv.body) inputs.body = String(argv.body);
  if (typeof argv['assigned-actor'] === 'string' && argv['assigned-actor']) {
    inputs.assignedActor = String(argv['assigned-actor']);
  }
  if (typeof argv.by === 'string' && argv.by) inputs.by = String(argv.by);

  // AISDLC-463 — `--timebox-hours <N>` is an ergonomic numeric alias for the
  // existing `--timebox` ISO-duration flag. We map it to ISO form and feed it
  // through the SAME parseTimebox / expiry machinery — no duplicate logic.
  // Passing both is a clear conflict; error rather than silently picking one.
  const hasTimebox = typeof argv.timebox === 'string' && argv.timebox;
  const hasTimeboxHours = argv['timebox-hours'] !== undefined && argv['timebox-hours'] !== null;
  if (hasTimebox && hasTimeboxHours) {
    throw new Error('--timebox and --timebox-hours are mutually exclusive — pass only one');
  }
  if (hasTimebox) {
    // parseTimebox throws on invalid input; the caller catches + fail()s
    // with the operator-friendly message via the surrounding try/catch.
    inputs.timebox = parseTimebox(String(argv.timebox)).duration;
  } else if (hasTimeboxHours) {
    const hours = Number(argv['timebox-hours']);
    inputs.timebox = parseTimebox(hoursToIsoDuration(hours)).duration;
  }

  if (argv.priority !== undefined && argv.priority !== null && String(argv.priority) !== '') {
    const p = String(argv.priority);
    if (!DECISION_PRIORITIES.includes(p as DecisionPriority)) {
      throw new Error(`--priority must be one of ${DECISION_PRIORITIES.join('|')} (got: ${p})`);
    }
    inputs.priority = p as DecisionPriority;
  }

  if (argv['impact-score'] !== undefined && argv['impact-score'] !== null) {
    const n = Number(argv['impact-score']);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      throw new Error(
        `--impact-score must be a number in [0,100] (got: ${String(argv['impact-score'])})`,
      );
    }
    inputs.impactScore = n;
  }

  if (typeof argv['autonomous-fallback'] === 'string' && argv['autonomous-fallback']) {
    const fb = String(argv['autonomous-fallback']);
    if (!options.some((o) => o.id === fb)) {
      throw new Error(
        `--autonomous-fallback "${fb}" must reference one of the declared option ids: ${options.map((o) => o.id).join(', ')}`,
      );
    }
    inputs.autonomousFallbackOptionId = fb;
  }

  Object.assign(inputs, requireRecommendation(argv.recommended, argv.reason, options));

  // AISDLC-703 (DEC-0053): governance-change tag and the weakening-fallback rule.
  // The tag is derived when scope, context-ref or body names a governance surface;
  // an author can add it but never remove a derived one (--governance-change has
  // no value that clears the tag, and yargs refuses --no-governance-change).
  if (typeof argv['governance-change'] === 'string' && argv['governance-change']) {
    const weakens = ([] as unknown[])
      .concat(argv.weakens ?? [])
      .map(String)
      .filter(Boolean);
    inputs.governanceChange = {
      kind: String(argv['governance-change']) as GovernanceChange['kind'],
      weakeningOptionIds: weakens,
    };
  } else if (argv.weakens !== undefined) {
    throw new Error('--weakens needs --governance-change weakening');
  }

  if (typeof argv['context-ref'] === 'string' && argv['context-ref']) {
    inputs.contextRef = String(argv['context-ref']);
  }

  if (typeof argv['standing-rule'] === 'string' && argv['standing-rule']) {
    const rule = String(argv['standing-rule']).trim();
    if (rule === '') throw new Error('--standing-rule must not be blank');
    if (/[\r\n\u2028\u2029]/.test(rule)) throw new Error('--standing-rule must be a single line');
    inputs.standingRule = rule;
  }

  return inputs;
}

// ── CLI builder ──────────────────────────────────────────────────────────────

/** Collaborators the CLI takes from outside; tests inject them, production builds the real ones. */
export interface DecisionsCliDeps {
  /** Builds the escalation-chain collaborators (roster, identity, messaging, events, board). */
  chain?: (workDir: string) => ChainDeps;
  /** Runs `gh` for the escalate target precheck (AISDLC-1509). */
  runner?: CommandRunner;
}

/** AISDLC-1388: refusal for `add --file` without `--pr`. */
const ADD_FILE_NEEDS_PR = 'add --file needs --pr: a filing branch without a PR never lands';

/** AISDLC-1579: refusal for `answer --file` without `--pr`. */
const ANSWER_FILE_NEEDS_PR = 'answer --file needs --pr: a filing branch without a PR never lands';

export function buildDecisionsCli(cliDeps: DecisionsCliDeps = {}): Argv {
  const loadChain = async () => {
    const { createSystemChainDeps } = await import('../decisions/escalation-chain.js');
    return cliDeps.chain ?? createSystemChainDeps;
  };
  const callerAuthority = async (workDir: string) => {
    const { lookupCaller } = await import('../decisions/escalation-chain.js');

    const chainFor = await loadChain();
    try {
      return verifiedAuthority(lookupCaller(chainFor(workDir)));
    } catch {
      return verifiedAuthority({ caller: null, error: 'identity unavailable' });
    }
  };
  // AISDLC-874: writes resolve from the raw --work-dir, not the read root.
  let rawWorkDir = process.cwd();
  const writeRoot = (file = false): string => {
    try {
      return resolveWriteRoot(rawWorkDir, process.env, { file });
    } catch (e) {
      return fail((e as Error).message);
    }
  };
  return yargs(hideBin(process.argv))
    .scriptName('cli-decisions')
    .usage('Usage: $0 <command> [options]\n\nRFC-0035 Decision Catalog CLI (Phase 1).')
    .option('work-dir', {
      alias: 'w',
      describe:
        'Project root (defaults to cwd). Resolves the event log under <work-dir>/.ai-sdlc/_decisions/events/. From a linked worktree the main checkout is used instead (AISDLC-825).',
      type: 'string',
      default: process.cwd(),
      coerce: (v: string) => {
        rawWorkDir = v;
        return resolveCatalogRoot(v);
      },
    })
    .option('file', {
      type: 'boolean',
      default: false,
      describe:
        'AISDLC-1161: file the event through cli-file (own worktree from origin/main, branch ai-sdlc/file-<dec>-<type>-<hhmm>) instead of writing the local store; works from the Pattern-C parent. `add --file` needs --pr; an answer for a decision still on its open add filing PR is appended to that branch (AISDLC-1388).',
    })
    .option('pr', {
      type: 'boolean',
      default: false,
      describe: 'With --file: open the pull request.',
    })
    .command(
      'list',
      'List decisions projected from the event log. Default sort is timebox-remaining ascending (most-urgent first; untimeboxed sorted last by created date).',
      (y) =>
        y
          .option('format', {
            type: 'string',
            choices: ['json', 'table'] as const,
            default: 'table' as const,
          })
          .option('sort', {
            type: 'string',
            choices: ['timebox', 'created'] as const,
            default: 'timebox' as const,
            describe:
              'AISDLC-447 — sort order. `timebox` = timebox-remaining ascending (most-urgent first); `created` = legacy creation-order ascending.',
          })
          .option('ranked', {
            type: 'boolean',
            default: false,
            describe:
              'AISDLC-463 — rank pending decisions by priority × impact × urgency-decay (most-urgent first). priorityWeight (critical=4/high=3/medium=2/low=1, default low) × impactFactor ((impactScore/100)+1, default impact 50) × urgencyDecay (expired=3 / <1h=2 / <24h=1.5 / else or untimeboxed=1). Ties break by created ascending. Overrides --sort when set.',
          })
          .option('expired', {
            type: 'boolean',
            default: false,
            describe:
              'AISDLC-447 — filter to decisions whose timebox has expired AND are still unresolved (lifecycle ≠ answered / archived / superseded / withdrawn).',
          })
          .option('route', {
            type: 'string',
            choices: ESCALATION_ROUTES,
            describe:
              'AISDLC-668.2 — keep only decisions currently at this tier (operational or design). A decision with no recorded routing counts as design, the escalate default.',
          })
          .option('scope-prefix', {
            type: 'string',
            describe:
              'AISDLC-1438 — keep only decisions whose scope starts with this prefix, e.g. `dependency-limit:` lists every escalated dependency limit (rate limit, API quota, platform limit).',
          })
          .option('all', {
            type: 'boolean',
            default: false,
            describe:
              'AISDLC-1545 — include settled decisions (answered, superseded, archived, withdrawn). By default `list` shows only decisions still waiting for an answer.',
          }),
      async (argv) => {
        const workDir = String(argv['work-dir']);
        if (!isDecisionCatalogEnabled()) {
          // Degrade open per AC#6 — read paths return empty + a stderr notice.
          warnToStderr(decisionCatalogDisabledMessage());
          if (String(argv.format) === 'json') {
            emit({ ok: true, enabled: false, decisions: [], skipped: 0 });
          } else {
            emitText('(decision catalog feature flag is off — no decisions)');
          }
          return;
        }
        const { decisions: rawDecisions, skipped, skippedFiles } = listDecisions({ workDir });
        // Apply --expired filter BEFORE sort so the urgency ordering only
        // reflects the visible subset.
        const expiredFiltered = argv.expired ? filterExpiredDecisions(rawDecisions) : rawDecisions;
        const route = argv.route as string | undefined;
        const routeFiltered =
          route === undefined
            ? expiredFiltered
            : expiredFiltered.filter(
                (d) => !isLogOnlyAlarm(d) && (d.status.escalationTier ?? 'design') === route,
              );
        const scopePrefix = argv['scope-prefix'] as string | undefined;
        const scopeFiltered =
          scopePrefix === undefined
            ? routeFiltered
            : routeFiltered.filter((d) => d.metadata.scope.startsWith(scopePrefix));
        // AISDLC-1545 — settled decisions are history; hide them unless --all.
        const filtered = argv.all
          ? scopeFiltered
          : scopeFiltered.filter((d) => !isClosedLifecycle(d.status.lifecycle));
        const hidden = scopeFiltered.length - filtered.length;
        // AISDLC-463 — `--ranked` is a third ordering mode alongside the
        // AISDLC-447 `--sort timebox|created`. When set it takes precedence
        // (the priority × impact × urgency formula subsumes the plain
        // timebox-remaining order).
        let decisions: Decision[];
        if (argv.ranked) {
          decisions = rankDecisions(filtered);
        } else if (argv.sort === 'created') {
          decisions = filtered;
        } else {
          decisions = sortDecisionsByTimeboxUrgency(filtered);
        }
        // AISDLC-1700: an open RFC question without a ledger is shown as not researched.
        const { isNotResearched } = await import('../decisions/rfc-oq-records.js');
        const notResearched = new Set(
          decisions.filter((d) => isNotResearched(d, workDir)).map((d) => d.metadata.id),
        );
        if (String(argv.format) === 'json') {
          const marked = decisions.map((d) =>
            notResearched.has(d.metadata.id) ? { ...d, researched: false } : d,
          );
          emit({
            ok: true,
            enabled: true,
            decisions: marked,
            skipped,
            ...(skippedFiles.length > 0 ? { skippedFiles } : {}),
            hiddenSettled: hidden,
          });
        } else {
          process.stdout.write(renderListTable(decisions, notResearched));
          if (hidden > 0) {
            emitText(`(${hidden} settled decision(s) hidden; pass --all to show them)`);
          }
          if (skipped > 0) emitText(`(${skipped} malformed event line(s) skipped)`);
          for (const f of skippedFiles) emitText(`  skipped ${formatSkippedFile(f)}`);
        }
      },
    )
    .command(
      'show <id>',
      'Render one decision with its full event history + the Phase 6 decision support surface (recommendation / counter-arguments / sub-decision graph / Stage A-B-C provenance).',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id (DEC-NNNN).',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          })
          .option('support-surface-only', {
            type: 'boolean',
            default: false,
            describe:
              'Emit only the RFC-0035 Phase 6 decision support surface (problem / options / recommendation / counter-arguments / sub-decision graph / Stage A-B-C provenance). Suppresses the audit-style header + event history.',
          }),
      // NB: yargs only propagates handler errors via parseAsync rejection
      // when the handler is async — sync throws get swallowed. Keep this
      // (and every handler that calls fail() / process.exit) `async` so
      // tests can assert exits via `.rejects.toThrow`.
      async (argv) => {
        const workDir = String(argv['work-dir']);
        const id = String(argv.id);
        const supportSurfaceOnly = Boolean(argv['support-surface-only']);
        if (!/^DEC-\d{4,}$/.test(id)) {
          fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        }
        if (!isDecisionCatalogEnabled()) {
          warnToStderr(decisionCatalogDisabledMessage());
          if (String(argv.format) === 'json') {
            emit({ ok: true, enabled: false, decision: null });
          } else {
            emitText('(decision catalog feature flag is off — no decisions)');
          }
          return;
        }
        const decision = projectDecision(id, { workDir });
        if (decision === null) {
          const skippedFiles = skippedFilesNaming(id, { workDir });
          if (String(argv.format) === 'json') {
            emit({
              ok: false,
              enabled: true,
              decision: null,
              reason: 'not-found',
              ...(skippedFiles.length > 0 ? { skippedFiles } : {}),
            });
          } else {
            emitText(`(no decision found for ${id})`);
            for (const f of skippedFiles) emitText(`  skipped ${formatSkippedFile(f)}`);
          }
          process.exit(1);
        }
        const { isNotResearched } = await import('../decisions/rfc-oq-records.js');
        if (String(argv.format) === 'json') {
          // Always include the structured support view alongside the raw
          // decision so callers (TUI, web surface) can consume it without
          // re-deriving. `supportSurface: null` is not used — the view is
          // always buildable from the decision (empty sections when stages
          // haven't run, per AC#5).
          const supportSurface: DecisionSupportView = buildDecisionSupportView(decision);
          emit({
            ok: true,
            enabled: true,
            decision,
            supportSurface,
            ...(isNotResearched(decision, workDir) ? { researched: false } : {}),
          });
        } else if (supportSurfaceOnly) {
          process.stdout.write(renderDecisionSupportSurface(buildDecisionSupportView(decision)));
        } else {
          if (isNotResearched(decision, workDir)) {
            emitText(
              awaitsRealOptions(decision)
                ? 'AWAITING RESEARCH: no options yet; attach with `evidence attach ... --option id:description --recommend id --reason text --counter-argument text`.'
                : 'NOT RESEARCHED: no evidence ledger; attach one with `evidence attach`.',
            );
          }
          process.stdout.write(renderShowWithSupportSurface(decision));
        }
      },
    )
    .command(
      'open-rfc-questions <rfc>',
      'AISDLC-1700 — open one record (source rfc-open-question, no ledger) for each unresolved Open Question of an RFC that has none. Answering still needs a passing ledger.',
      (y) =>
        y
          .positional('rfc', { type: 'string', demandOption: true, describe: 'RFC-NNNN' })
          .option('by', { type: 'string', describe: "Author 'by' field of the records." }),
      async (argv) => {
        const { nextDecisionIdDurable } = await import('../decisions/remote-persist.js');
        const { recordEvents } = await import('./decisions-record.js');
        const { findUnrecordedOqs } = await import('../decisions/rfc-oq-records.js');
        const { resolveRfcFilePath } = await import('../dor/upstream-oq-gate.js');
        // One filing PR per record is not wanted: the events go in the RFC's own PR.
        if (argv.file) fail('open-rfc-questions: --file is not supported');
        const workDir = writeRoot(Boolean(argv.file));
        if (!isDecisionCatalogEnabled()) {
          fail(decisionCatalogDisabledMessage());
        }
        const rfcId = String(argv.rfc).toUpperCase();
        if (!/^RFC-\d{4}$/.test(rfcId)) fail(`open-rfc-questions: expected RFC-NNNN, got ${rfcId}`);
        const projectRoot = String(argv['work-dir']);
        // AISDLC-1841: a new RFC exists only in the worktree the records are written to.
        const rfcRoot = resolveRfcFilePath(rfcId, workDir) !== null ? workDir : projectRoot;
        const file = resolveRfcFilePath(rfcId, rfcRoot);
        if (file === null) fail(`open-rfc-questions: no file for ${rfcId} under spec/rfcs`);
        // A record may be in either store; both count, and neither id is reused.
        const questions = findUnrecordedOqs(readFileSync(file, 'utf8'), rfcId, [
          ...listDecisions({ workDir }).decisions,
          ...(workDir === projectRoot ? [] : listDecisions({ workDir: projectRoot }).decisions),
        ]);
        const rel = relative(rfcRoot, file);
        const by =
          typeof argv.by === 'string' && argv.by.trim() !== ''
            ? argv.by
            : process.env.AI_SDLC_ACTIVE_TASK_ID
              ? `dispatched-session:${process.env.AI_SDLC_ACTIVE_TASK_ID}`
              : (process.env.USER ?? 'unknown-cli');
        for (const [i, q] of questions.entries()) {
          const decisionId = nextDecisionIdDurable({ workDir, alsoLocal: [projectRoot] });
          const event = makeDecisionOpenedEvent({
            decisionId,
            source: 'rfc-open-question',
            scope: `rfc:${rfcId}`,
            summary: `${rfcId} OQ-${q.id}: ${q.title}`,
            body: `Open question ${q.id} of \`${rel}\` (line ${q.line}). The RFC holds the question text. Not researched: no evidence ledger is attached.`,
            reversible: true,
            options: [],
            awaitingResearch: true,
            by,
          });
          // One sync of the catalog after the last record, not one per record.
          recordEvents(argv, workDir, decisionId, [event], i === questions.length - 1);
          emitText(`decision added: ${decisionId} (${rfcId} OQ-${q.id})`);
        }
        if (questions.length === 0) emitText(`${rfcId}: every open question has a record`);
      },
    )
    .command(
      'add',
      'Author a new Decision. Pass --summary + --scope + --option to skip the interactive prompt.',
      (y) =>
        y
          .option('summary', {
            type: 'string',
            describe: 'One-line decision summary.',
          })
          .option('body', {
            type: 'string',
            describe: 'Full problem statement (markdown).',
          })
          .option('source', {
            type: 'string',
            choices: DECISION_SOURCES as unknown as string[],
            default: 'ad-hoc',
            describe: 'Generator class — see RFC-0035 §4.1.',
          })
          .option('scope', {
            type: 'string',
            describe: "Scope reference (e.g. 'rfc:RFC-0035', 'issue:AISDLC-285', 'workspace').",
          })
          .option('reversible', {
            type: 'boolean',
            default: true,
            describe: 'OQ-3/OQ-12 — gates auto-apply + override window. Default true.',
          })
          .option('option', {
            type: 'array',
            string: true,
            describe:
              "Repeat for each option: 'id:description' (e.g. --option opt-a:'Keep as-is').",
          })
          .option('assigned-actor', {
            type: 'string',
            describe: 'Optional initial routing — assigned actor email/login.',
          })
          .option('by', {
            type: 'string',
            describe:
              "Author 'by' field on the decision-opened event (default: the dispatched session, else $USER).",
          })
          .option('allow-duplicate', {
            type: 'boolean',
            default: false,
            describe:
              'AISDLC-1406 — open a decision even when an open one has the exact same summary.',
          })
          .option('id', {
            type: 'string',
            describe: 'Override the auto-allocated DEC-NNNN id (advanced).',
          })
          .option('timebox', {
            type: 'string',
            describe: `AISDLC-447 — operator-authored timebox. ISO-8601 duration (PT4H, P1D, P7D, P30D, ...) or alias (${Object.keys(TIMEBOX_CATEGORICAL_ALIASES).join('|')}). When set, the decision sorts to the top of \`list\` urgency + expires at created+duration. Default when --autonomous-fallback is given without a timebox: 10 hours (two 5-hour windows, from decisions-config).`,
          })
          .option('timebox-hours', {
            type: 'number',
            describe:
              'AISDLC-463 — ergonomic numeric timebox alias. `--timebox-hours 4` ≡ `--timebox PT4H`; maps onto the same expiry machinery. Mutually exclusive with --timebox.',
          })
          .option('priority', {
            type: 'string',
            choices: DECISION_PRIORITIES as unknown as string[],
            describe:
              'AISDLC-463 — operator-authored categorical priority (critical/high/medium/low). Feeds `list --ranked`.',
          })
          .option('impact-score', {
            type: 'number',
            describe:
              'AISDLC-463 — operator-authored impact score in [0,100] (downstream blast-radius). Feeds `list --ranked`.',
          })
          .option('autonomous-fallback', {
            type: 'string',
            describe:
              'AISDLC-463 — option id auto-selected by `auto-expire` when the timebox lapses unanswered. Must reference a declared --option id.',
          })
          .option('recommended', {
            type: 'string',
            describe:
              'Required. AISDLC-1447 — option id the session that framed the question recommended. Must reference a declared --option id. Feeds the RFC-0049 OQ-8 deviation set.',
          })
          .option('reason', {
            type: 'string',
            describe: 'Required. AISDLC-1765 — why the --recommended option is recommended.',
          })
          .option('counter-argument', { type: 'string', describe: COUNTER_ARGUMENT_DESCRIBE })
          .option('governance-change', {
            type: 'string',
            choices: ['weakening', 'tightening'] as const,
            describe:
              'AISDLC-703 — tag a decision that changes a governance control. A weakening decision needs --weakens and its --autonomous-fallback must be a non-weakening option.',
          })
          .option('weakens', {
            type: 'string',
            array: true,
            describe:
              'AISDLC-703 — option id that weakens a control (repeatable). Only with --governance-change weakening.',
          })
          .option('context-ref', {
            type: 'string',
            describe:
              'AISDLC-463 — surfacing-context backlink (a PR url, `pr:N`, or task id) recorded for the audit trail.',
          })
          .option('standing-rule', {
            type: 'string',
            describe:
              'AISDLC-873 — one-line standing rule; once answered and on main it renders into the dispatch and executor prompts.',
          })
          .option('evidence', {
            type: 'string',
            describe:
              'AISDLC-1452 — path of the passing evidence ledger (cli-decisions evidence check) behind this decision. Required unless --source subagent-escalation; stored as .ai-sdlc/decisions/evidence/DEC-NNNN.json (in the filing PR with --file).',
          })
          .option('draft', {
            type: 'string',
            describe:
              'AISDLC-1664 — path of the draft the --evidence ledger covers (same hash); stored in the ledger and shown on the Decisions screen.',
          })
          .option('structure', { type: 'string', describe: STRUCTURE_DESCRIBE })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { loadDecisionsConfig, resolveTimeboxConfig } =
          await import('../decisions/decisions-config.js');
        const { assertDecisionIdFree, nextDecisionIdDurable } =
          await import('../decisions/remote-persist.js');
        const { recordEvents } = await import('./decisions-record.js');

        // AISDLC-1388: nothing lands a filing branch without a PR.
        if (argv.file && !argv.pr) fail(ADD_FILE_NEEDS_PR);
        const workDir = writeRoot(Boolean(argv.file));
        if (!isDecisionCatalogEnabled()) {
          // AC#6 — degrade-open is read-only; the mutating path refuses.
          fail(
            decisionCatalogDisabledMessage() +
              '\n[cli-decisions] add: refusing to mutate the event log while the flag is off.',
          );
        }

        const hasAnyFlag =
          argv.summary !== undefined ||
          argv.scope !== undefined ||
          (Array.isArray(argv.option) && argv.option.length > 0);
        // NB: the AISDLC-463 author flags (--priority / --impact-score /
        // --autonomous-fallback / --context-ref / --timebox-hours) never appear
        // without --summary/--scope/--option (they decorate an add), so the
        // interactive-mode trigger above already covers them.

        let inputs: AddInputs;
        try {
          if (hasAnyFlag) {
            inputs = gatherAddInputsFromFlags(argv as Record<string, unknown>);
          } else {
            if (!process.stdin.isTTY) {
              fail(
                'no flags supplied and stdin is not a TTY — pass --summary/--scope/--option or run from a terminal',
              );
            }
            inputs = await gatherAddInputsInteractive();
          }
          finalizeGovernanceChange(inputs);
          // DEC-0059: a decision with an --autonomous-fallback is class (b); without an
          // explicit timebox it gets the configured default (two 5-hour windows, 10 hours).
          if (inputs.timebox === undefined && inputs.autonomousFallbackOptionId !== undefined) {
            inputs.timebox = parseTimebox(
              hoursToIsoDuration(
                resolveTimeboxConfig(loadDecisionsConfig({ workDir })).defaultHours,
              ),
            ).duration;
          }
        } catch (err) {
          fail((err as Error).message);
        }

        // AISDLC-1406: every decision-opened event carries an author.
        if (inputs.by === undefined || inputs.by.trim() === '') {
          const taskId = process.env.AI_SDLC_ACTIVE_TASK_ID;
          inputs.by = taskId ? `dispatched-session:${taskId}` : (process.env.USER ?? 'unknown-cli');
        }

        // AISDLC-1406: refuse a second open decision with the same summary.
        if (argv['allow-duplicate'] !== true) {
          const twin = listDecisions({ workDir }).decisions.find(
            (d) =>
              d.status.lifecycle === 'open' &&
              d.spec.summary.trim() === inputs.summary.trim() &&
              d.metadata.id !== argv.id,
          );
          if (twin) {
            fail(
              `add: refused, ${twin.metadata.id} is already open with this exact summary; answer or supersede it, or pass --allow-duplicate`,
            );
          }
        }

        // AISDLC-1452 decision gate: a decision rests on a passing evidence ledger. An
        // escalation is the question, not the answer, so it is the one exemption.
        let ledgerText: string | null = null;
        let structure: unknown;
        if (typeof argv.structure === 'string') {
          try {
            structure = readStructure(
              'add',
              argv.structure,
              typeof argv.draft === 'string' ? argv.draft : undefined,
            );
          } catch (e) {
            if (!(e instanceof AnswerRefused)) throw e;
            fail(e.message);
          }
        }
        const scope: RecordScope = { recordOptions: { ids: inputs.options.map((o) => o.id) } };
        let draftText: string | undefined;
        if (typeof argv.draft === 'string') {
          try {
            draftText = readDraft('add', argv.draft);
          } catch (e) {
            if (!(e instanceof AnswerRefused)) throw e;
            fail(e.message);
          }
        }
        if (inputs.source !== 'subagent-escalation') {
          if (typeof argv.evidence !== 'string' || argv.evidence.trim() === '') {
            fail(
              'add: refused, --evidence <ledger> is required (a passing evidence ledger from the decision-rubric research step; only --source subagent-escalation is exempt). Check one with: node pipeline-cli/bin/cli-decisions.mjs evidence check <ledger>',
            );
          }
          ledgerText = requirePassingLedger('add', argv.evidence, String(argv['work-dir']), {
            ...scope,
            draftText,
          });
        }
        if (draftText !== undefined) {
          if (ledgerText === null) fail('add: --draft needs --evidence <ledger>');
          try {
            ledgerText = ledgerWithDraft(
              'add',
              ledgerText,
              draftText,
              String(argv['work-dir']),
              scope,
              structure,
            );
          } catch (e) {
            if (!(e instanceof AnswerRefused)) throw e;
            fail(e.message);
          }
        }

        const decisionId =
          typeof argv.id === 'string' && argv.id
            ? String(argv.id)
            : nextDecisionIdDurable({ workDir });
        if (typeof argv.id === 'string' && argv.id) {
          try {
            assertDecisionIdFree(decisionId, { workDir });
          } catch (err) {
            fail((err as Error).message);
          }
        }

        // RFC-0035 AISDLC-447 — when --timebox is set, compute expiry from
        // the SAME `now` we'll stamp on the event so the two derived fields
        // agree to the millisecond (the factory uses Date.now() if `now` is
        // omitted, but we want a single shared reference for both).
        const eventNow = new Date();
        let timeboxExpiresAt: string | undefined;
        if (inputs.timebox !== undefined) {
          try {
            const parsed = parseTimebox(inputs.timebox);
            timeboxExpiresAt = computeTimeboxExpiresAt(parsed.durationMs, eventNow);
          } catch (err) {
            // This is belt-and-suspenders — gatherAddInputs* already validated.
            fail((err as Error).message);
          }
        }

        const event = makeDecisionOpenedEvent({
          decisionId,
          source: inputs.source,
          scope: inputs.scope,
          summary: inputs.summary,
          ...(inputs.body !== undefined ? { body: inputs.body } : {}),
          reversible: inputs.reversible,
          options: inputs.options,
          ...(inputs.assignedActor !== undefined
            ? { routing: { assignedActor: inputs.assignedActor } }
            : {}),
          ...(inputs.by !== undefined ? { by: inputs.by } : {}),
          ...(inputs.timebox !== undefined ? { timebox: inputs.timebox } : {}),
          ...(timeboxExpiresAt !== undefined ? { timeboxExpiresAt } : {}),
          // AISDLC-463 — operator-authored ranking + fallback + context fields.
          ...(inputs.priority !== undefined ? { priority: inputs.priority } : {}),
          ...(inputs.impactScore !== undefined ? { impactScore: inputs.impactScore } : {}),
          ...(inputs.autonomousFallbackOptionId !== undefined
            ? { autonomousFallbackOptionId: inputs.autonomousFallbackOptionId }
            : {}),
          recommendedOptionId: inputs.recommendedOptionId,
          recommendationReason: inputs.recommendationReason,
          counterArgument: optionalText(argv['counter-argument']),
          ...(inputs.contextRef !== undefined ? { contextRef: inputs.contextRef } : {}),
          ...(inputs.standingRule !== undefined ? { standingRule: inputs.standingRule } : {}),
          ...(inputs.governanceChange !== undefined
            ? { governanceChange: inputs.governanceChange }
            : {}),
          now: eventNow,
        });

        const ledgerFiles =
          ledgerText !== null && argv.file
            ? [{ rel: decisionLedgerRel(decisionId), content: ledgerText }]
            : [];
        const filed = recordEvents(argv, workDir, decisionId, [event], true, ledgerFiles);
        if (ledgerText !== null && !argv.file) {
          storeLedgerLocally(workDir, decisionId, ledgerText, String(argv['work-dir']));
        }
        const path = filed.path;
        const decision = filed.filed ? null : projectDecision(decisionId, { workDir });

        if (String(argv.format) === 'json') {
          emit({ ok: true, decisionId, path, decision });
        } else {
          emitText(`decision added: ${decisionId}`);
          emitText(`  event log: ${path}`);
          emitText(`  summary:   ${inputs.summary}`);
          emitText(`  options:   ${inputs.options.map((o) => o.id).join(', ')}`);
          if (inputs.timebox !== undefined && timeboxExpiresAt) {
            emitText(`  timebox:   ${inputs.timebox} (expires ${timeboxExpiresAt})`);
          }
          if (inputs.priority !== undefined) emitText(`  priority:  ${inputs.priority}`);
          if (inputs.impactScore !== undefined) emitText(`  impact:    ${inputs.impactScore}`);
          if (inputs.autonomousFallbackOptionId !== undefined) {
            emitText(`  fallback:  ${inputs.autonomousFallbackOptionId}`);
          }
          emitText(`  recommended: ${inputs.recommendedOptionId}`);
          if (inputs.contextRef !== undefined) emitText(`  context:   ${inputs.contextRef}`);
        }
      },
    )
    .command(
      'import <path>',
      'AISDLC-1491 — record historical decisions (ADRs, dated tables, plan rows) from a JSON array of {date, by, summary, decision, rationale?, source: {file, ref}, supersedes?}. Each item gets an opened + answered event pair dated at its original date (source historical-import, no evidence ledger); a supersedes ref in the batch marks the named record superseded. Refuses the whole batch on any invalid item; re-running an imported batch writes nothing. Prints the ref-to-DEC-id map as JSON. With --file --pr the batch is filed as one branch and one PR.',
      (y) =>
        y
          .positional('path', {
            type: 'string',
            demandOption: true,
            describe: 'JSON file holding the array of historical decisions.',
          })
          .option('task-id', {
            type: 'string',
            describe:
              'With --file: task id named in the filing commit (default: active task, else planner).',
          }),
      async (argv) => {
        const { fileDecisionBatch } = await import('./file.js');
        const { nextDecisionIdDurable } = await import('../decisions/remote-persist.js');
        const { recordEvents } = await import('./decisions-record.js');

        if (argv.file && !argv.pr) {
          fail('import --file needs --pr: a filing branch without a PR never lands');
        }
        const workDir = writeRoot(Boolean(argv.file));
        if (!isDecisionCatalogEnabled()) {
          fail(
            decisionCatalogDisabledMessage() +
              '\n[cli-decisions] import: refusing to mutate the event log while the flag is off.',
          );
        }
        const path = String(argv.path);
        let raw: unknown;
        try {
          raw = JSON.parse(readFileSync(path, 'utf8'));
        } catch (err) {
          fail(`import: cannot read ${path}: ${(err as Error).message}`);
        }
        let plan: ImportPlan;
        try {
          const items = parseImportItems(raw);
          const readRoot = String(argv['work-dir']);
          const known = readDecisionEvents({ workDir: readRoot }).events;
          if (workDir !== readRoot) known.push(...readDecisionEvents({ workDir }).events);
          plan = planHistoricalImport(items, importedRecords(known), () =>
            nextDecisionIdDurable({ workDir }),
          );
          for (const e of plan.events) {
            const bad = validateDecisionEvent(e);
            if (bad) throw new ImportRefusal(`${e.decisionId}: ${bad}`);
          }
        } catch (err) {
          fail(`import: refused, nothing written.\n${(err as Error).message}`);
        }
        let where: string | null = null;
        if (plan.events.length > 0) {
          if (argv.file) {
            const taskId =
              (typeof argv['task-id'] === 'string' && argv['task-id'].trim()) ||
              process.env.AI_SDLC_ACTIVE_TASK_ID?.trim() ||
              'planner';
            try {
              const r = fileDecisionBatch(workDir, {
                taskId,
                pr: true,
                events: plan.events as unknown as Array<Record<string, unknown>>,
                what: 'historical decisions',
              });
              where = r.prUrl ?? r.branch;
            } catch (err) {
              fail(`import: ${(err as Error).message}`);
            }
          } else {
            // Not --file here, so recordEvents appends every event locally and persists once.
            recordEvents(argv, workDir, plan.events[0].decisionId, plan.events, true);
            where = resolveEventsDir(workDir);
          }
        }
        emit({
          ok: true,
          imported: plan.alreadyImported ? 0 : Object.keys(plan.map).length,
          alreadyImported: plan.alreadyImported,
          ...(where !== null ? { path: where } : {}),
          map: plan.map,
        });
      },
    )
    .command(
      'escalate',
      // AISDLC-480 — machine-friendly path for dispatched sessions.
      // A developer subagent that hits a blocking decision point (OQ, scope-creep
      // choice, or AskUserQuestion-class question) calls this subcommand instead
      // of dead-lettering the question into a PR comment or hanging.
      //
      // Differences from plain `add`:
      //  • Always sets source=subagent-escalation (not configurable).
      //  • Requires --task-id and --source-worktree for resume context (AC-4).
      //  • --exit-code 1 flag: after writing the record, exits non-zero so a
      //    caller can detect the clean-fail and print the decision-id (AC-2).
      //  • Scope is auto-derived from --task-id when --scope is absent.
      //  • Gated on AI_SDLC_DECISION_CATALOG like all mutating commands.
      //
      // Non-interactive by design (no TTY fallback) — dispatched sessions
      // always have all context available as flags.
      'AISDLC-480 — route a dispatched-session escalation to the Decision Catalog. Records a subagent-escalation Decision with resume context (taskId, sourceWorktree) and optionally exits non-zero so the calling script detects the clean-fail.',
      (y) =>
        y
          .option('summary', {
            type: 'string',
            demandOption: true,
            describe: 'One-line description of the decision that is blocking the session.',
          })
          .option('task-id', {
            type: 'string',
            demandOption: true,
            describe:
              'Backlog task id (e.g. AISDLC-480) — carried on the catalog record for resume routing.',
          })
          .option('source-worktree', {
            type: 'string',
            demandOption: true,
            describe:
              'Absolute path of the worktree this session is running in. Recorded for operator resume (e.g. `$(pwd)`).',
          })
          .option('option', {
            type: 'array',
            string: true,
            demandOption: true,
            describe:
              "Repeat for each option: 'id:description' (e.g. --option opt-a:'proceed with assumption'). At least one required.",
          })
          .option('recommended', {
            type: 'string',
            describe: 'Required. AISDLC-1765 — the --option id you recommend.',
          })
          .option('reason', {
            type: 'string',
            describe: 'Required. AISDLC-1765 — why the --recommended option is recommended.',
          })
          .option('counter-argument', { type: 'string', describe: COUNTER_ARGUMENT_DESCRIBE })
          .option('body', {
            type: 'string',
            describe: 'Full context or problem statement. Markdown ok.',
          })
          .option('scope', {
            type: 'string',
            describe:
              "Scope reference override. Defaults to 'task:<task-id>' when omitted (e.g. 'rfc:RFC-0035', 'workspace').",
          })
          .option('context-ref', {
            type: 'string',
            describe:
              'Surfacing-context backlink (PR url, `pr:N`, or task id). Auto-populated from --task-id when absent.',
          })
          .option('exit-code', {
            type: 'number',
            default: 0,
            describe:
              'AISDLC-480 AC-2 — exit code after writing the record. Pass 1 for the AskUserQuestion / non-interactive clean-fail pattern so the calling script detects the escalation.',
          })
          .option('route', {
            type: 'string',
            choices: ESCALATION_ROUTES,
            describe:
              'Tier that answers first: operational (sequencing, environment, retries) or design (RFC interpretation, scope, conflicting instructions). Defaults to design. Giving --route also notifies the receiving tier.',
          })
          .option('target-pr', {
            type: 'number',
            describe:
              'AISDLC-1509 — PR number the request is about; with --expect, nothing is recorded when the expected state already holds.',
          })
          .option('expect', {
            type: 'string',
            describe:
              'AISDLC-1509 — state the escalation asks for: label:<name>, merged or closed (needs --target-pr).',
          })
          .option('park', {
            type: 'boolean',
            default: false,
            describe:
              "Move this task's inflight manifest to blocked/ until the decision is answered, then exit non-zero so the executor stops this task and claims the next one.",
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { nextDecisionIdDurable } = await import('../decisions/remote-persist.js');
        const { callerOf, lookupCaller, emitRouted, notifyTier, tierSession } =
          await import('../decisions/escalation-chain.js');
        const { parkInflight, readInflightManifest } = await import('../dispatch/board.js');
        const { recordEvents } = await import('./decisions-record.js');

        const workDir = writeRoot(Boolean(argv.file));

        if (!isDecisionCatalogEnabled()) {
          // When the catalog is off: print to stderr and exit with the
          // requested code anyway so callers that pass --exit-code 1 still
          // get a non-zero exit (the clean-fail contract, AC-2).
          warnToStderr(decisionCatalogDisabledMessage());
          warnToStderr(
            '[cli-decisions] escalate: catalog off — decision NOT recorded. Set AI_SDLC_DECISION_CATALOG=1 to enable.',
          );
          const exitCode = typeof argv['exit-code'] === 'number' ? argv['exit-code'] : 0;
          if (exitCode !== 0) process.exit(exitCode);
          return;
        }

        const taskId = String(argv['task-id']).trim();
        const sourceWorktree = String(argv['source-worktree']).trim();
        const scope =
          typeof argv.scope === 'string' && argv.scope.trim()
            ? argv.scope.trim()
            : `task:${taskId}`;
        const contextRef =
          typeof argv['context-ref'] === 'string' && argv['context-ref']
            ? String(argv['context-ref'])
            : taskId;

        // Parse options — same format as `add` ('id:description' pairs).
        const optionInputs = (argv.option as string[] | undefined) ?? [];
        let options: DecisionOption[];
        let recommendation: ReturnType<typeof requireRecommendation>;
        try {
          options = parseOptionSpecs(optionInputs);
          recommendation = requireRecommendation(argv.recommended, argv.reason, options);
        } catch (err) {
          fail((err as Error).message);
        }

        // Build the body — prepend machine-readable resume context so an
        // operator doing `cli-decisions show <id>` sees enough to rerun.
        const userBody = typeof argv.body === 'string' && argv.body ? argv.body : undefined;
        const resumeBlock = `taskId: ${taskId}\nsourceWorktree: ${sourceWorktree}`;
        const body = userBody ? `${resumeBlock}\n\n${userBody}` : resumeBlock;

        // AISDLC-1509: drop an escalation whose requested PR state already holds.
        const prNum = typeof argv['target-pr'] === 'number' ? argv['target-pr'] : undefined;
        const expectRaw = typeof argv.expect === 'string' ? argv.expect : undefined;
        if ((prNum === undefined) !== (expectRaw === undefined)) {
          fail('--target-pr and --expect go together');
        }
        if (prNum !== undefined && expectRaw !== undefined) {
          let expectation;
          try {
            expectation = parseExpectation(expectRaw);
          } catch (err) {
            fail((err as Error).message);
          }
          const check = precheckPrState(
            cliDeps.runner ?? createSystemRunner(),
            prNum,
            expectation,
            workDir,
          );
          if (check.alreadyHolds) {
            if (String(argv.format) === 'json') {
              emit({ ok: true, recorded: false, alreadyHolds: true, observed: check.observed });
            } else {
              emitText(
                `[cli-decisions] escalation not recorded: ${expectRaw} already holds (${check.observed}).`,
              );
            }
            return;
          }
        }

        // Only a class-(c) scope reaches the operator; everything else goes to the planner.
        const classC = isClassCScope(scope);
        if (argv.route === 'operator' && !classC) {
          fail(
            `--route operator needs a class-(c) scope (legal, money, credentials, operator, dependency-limit:<x>); '${scope}' routes to the planner (design).`,
          );
        }
        const route: EscalationRoute =
          (argv.route as EscalationRoute | undefined) ?? defaultRouteForScope(scope);
        const park = argv.park === true;
        // The chain's side effects (roster, messages, events, parking) run only when the
        // caller opted in or the scope is class (c); a plain escalate records the route and nothing else.
        const chain =
          argv.route !== undefined || park || classC ? (await loadChain())(workDir) : undefined;
        const raisedBy = chain ? callerOf(chain)?.name : undefined;

        // A session may park only a manifest it claimed itself.
        if (park && chain) {
          const me = lookupCaller(chain).caller;
          const claimedBy = me ? readInflightManifest(chain.boardDir, taskId)?.workerId : undefined;
          if (me && claimedBy && claimedBy !== me.name) {
            fail(
              `cannot park ${taskId}: it is claimed by '${claimedBy}', not the calling session '${me.name}'. Park only your own task, or escalate without --park.`,
            );
          }
        }

        const decisionId = nextDecisionIdDurable({ workDir });
        const event = makeDecisionOpenedEvent({
          decisionId,
          // Only a caller that opted in (--route or --park) joins the chain; a plain
          // escalate stays outside tier-scoped answering and promotion.
          ...(chain
            ? { escalation: { route, taskId, parked: park, ...(raisedBy ? { raisedBy } : {}) } }
            : {}),
          source: 'subagent-escalation',
          scope,
          summary: String(argv.summary).trim(),
          body,
          reversible: true, // escalations are always reversible (operator picks an option)
          options: options!,
          ...recommendation!,
          counterArgument: optionalText(argv['counter-argument']),
          contextRef,
          by: `dispatched-session:${taskId}`,
        });

        const path = recordEvents(argv, workDir, decisionId, [event], true).path;

        let parkedOk = false;
        let notified: { sent: boolean; to?: string; reason?: string } | undefined;
        if (chain) {
          if (park) {
            try {
              parkedOk = parkInflight(chain.boardDir, taskId, decisionId);
            } catch (err) {
              warnToStderr(
                `[cli-decisions] escalate: could not park ${taskId}: ${(err as Error).message}`,
              );
            }
            if (!parkedOk) {
              warnToStderr(
                `[cli-decisions] escalate: ${taskId} has no inflight manifest to park; the decision is recorded.`,
              );
            }
          }
          const receiver = tierSession(chain, route);
          emitRouted(chain, { decisionId, route, taskId, routedTo: receiver?.name ?? route });
          notified = notifyTier(chain, route, decisionId, workDir);
        }

        if (String(argv.format) === 'json') {
          emit({
            ok: true,
            decisionId,
            taskId,
            sourceWorktree,
            path,
            exitCode: effectiveExitCode(argv['exit-code'], park),
            route,
            ...(raisedBy ? { raisedBy } : {}),
            ...(park ? { parked: parkedOk } : {}),
            ...(notified ? { notified } : {}),
          });
        } else {
          emitText(`[cli-decisions] escalation recorded: ${decisionId}`);
          emitText(`  task:     ${taskId}`);
          emitText(`  worktree: ${sourceWorktree}`);
          emitText(`  summary:  ${String(argv.summary).trim()}`);
          emitText(`  options:  ${options!.map((o) => o.id).join(', ')}`);
          emitText(`  route:    ${route}`);
          if (park) emitText(`  parked:   ${parkedOk ? 'yes (manifest in blocked/)' : 'no'}`);
          emitText(`  event log: ${path}`);
          emitText(`  operator: cli-decisions show ${decisionId}`);
          emitText(
            `  answer:   cli-decisions answer ${decisionId} <optionId> --by <who> --rationale "<why>"`,
          );
        }

        const exitCode = effectiveExitCode(argv['exit-code'], park);
        if (exitCode !== 0) process.exit(exitCode);
      },
    )
    .command(
      'migrate',
      'Split the legacy events.jsonl into one file per event under .ai-sdlc/_decisions/events/ (AISDLC-719). Keeps ids and order; idempotent.',
      (y) => y,
      async (argv) => {
        emit({ ok: true, ...migrateLegacyEventLog({ workDir: String(argv['work-dir']) }) });
      },
    )
    .command(
      'log-path',
      'Print the resolved per-event directory and legacy events.jsonl path (no read or write).',
      (y) => y,
      async (argv) => {
        const workDir = String(argv['work-dir']);
        const path = resolveEventLogPath(workDir);
        emit({
          ok: true,
          path,
          eventsDir: resolveEventsDir(workDir),
          exists: existsSync(path),
          sizeBytes: existsSync(path) ? readFileSync(path, 'utf8').length : 0,
        });
      },
    )
    .command(
      'score-a <id>',
      'Run Stage A deterministic scorer on a decision (RFC-0035 Phase 2).',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id (DEC-NNNN).',
          })
          .option('store', {
            type: 'boolean',
            default: false,
            describe:
              'Emit a recommendation-issued event to persist the Stage A result on the Decision record (AC#4).',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { makeRecommendationIssuedEvent, runBaselineStageA, runStageA } =
          await import('../decisions/stage-a.js');
        const { judgeStageA, DECISION_JUDGMENT_SOURCE_KIND } =
          await import('../decisions/judged.js');
        const { createJudgmentRunner } = await import('../judgment/runner.js');
        const { buildDependencyGraph } = await import('../deps/dependency-graph.js');
        const { isCompositionEnabled } = await import('../deps/snapshot.js');
        const { recordEvents } = await import('./decisions-record.js');

        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        if (!/^DEC-\d{4,}$/.test(id)) {
          fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        }
        if (!isDecisionCatalogEnabled()) {
          warnToStderr(decisionCatalogDisabledMessage());
          if (String(argv.format) === 'json') {
            emit({ ok: true, enabled: false, stageA: null });
          } else {
            emitText('(decision catalog feature flag is off — no decisions)');
          }
          return;
        }

        const decision = projectDecision(id, { workDir });
        if (decision === null) {
          fail(`decision not found: ${id}`);
        }

        const { decisions: allOpen } = listDecisions({ workDir });
        const openDecisions = allOpen.filter((d) => d.metadata.id !== id);

        // Load RFC-0014 dep-graph when AI_SDLC_DEPS_COMPOSITION is enabled.
        let graph: ReturnType<typeof buildDependencyGraph> | undefined;
        if (isCompositionEnabled()) {
          try {
            graph = buildDependencyGraph({ workDir });
          } catch {
            warnToStderr('[score-a] dep-graph unavailable — blast-radius will default to zeros');
          }
        }

        const runner = createJudgmentRunner({ workDir });
        const judged = await judgeStageA(decision, openDecisions, runner, {
          sourceKind: DECISION_JUDGMENT_SOURCE_KIND,
        });
        // What is stored (and returned as `stageA`) is the BASELINE Stage A: a saved actor
        // takes precedence in later routing and a saved resolvedByStageA feeds coverage, so
        // no judged answer may reach it. The judged view is for display only.
        const baselineStageA = runBaselineStageA({ decision, openDecisions, graph, workDir });
        const judgedStageA = judged
          ? runStageA({ decision, openDecisions, graph, workDir, judged })
          : undefined;
        const stageA = judgedStageA ?? baselineStageA;

        if (argv.store) {
          const event = makeRecommendationIssuedEvent({
            decisionId: id,
            stageAOutput: baselineStageA,
          });
          recordEvents(argv, workDir, id, [event]);
        }

        if (String(argv.format) === 'json') {
          emit({
            ok: true,
            enabled: true,
            decisionId: id,
            stageA: baselineStageA,
            ...(judgedStageA ? { judgedStageA } : {}),
            stored: Boolean(argv.store),
          });
        } else {
          emitText(`Stage A score for ${id}`);
          if (judgedStageA) emitText('  (display shows the judged result; the baseline is stored)');
          emitText(`  priority:       ${stageA.prioritySignal.toFixed(3)}`);
          emitText(`  resolvedByStageA: ${stageA.resolvedByStageA}`);
          emitText(`  routingActor:   ${stageA.routingActor ?? '(none — needs Stage B)'}`);
          emitText(`  reversibility:  ${stageA.reversibility}`);
          emitText(
            `  blast-radius:   tasks=${stageA.blastRadius.blockedTaskCount}  rfcs=${stageA.blastRadius.blockedRfcCount}  pillars=[${stageA.blastRadius.affectedPillars.join(', ')}]`,
          );
          emitText(`  treeDepth:      ${stageA.decisionTreeDepth}`);
          emitText(
            `  schema:         ${stageA.schemaValidity.valid ? 'valid' : 'invalid: ' + stageA.schemaValidity.reasons.join('; ')}`,
          );
          emitText(
            `  refs:           ${stageA.referenceResolution.resolved ? 'resolved' : 'broken: ' + stageA.referenceResolution.broken.join('; ')}`,
          );
          emitText(
            `  capacity:       ${stageA.capacityCheck.withinBudget ? 'within budget' : 'over budget'} — ${stageA.capacityCheck.reason}`,
          );
          emitText(
            `  duplicate:      ${stageA.duplicateDetection.isDuplicate ? 'candidate-dup: ' + stageA.duplicateDetection.candidateId : 'unique'} (sim=${stageA.duplicateDetection.similarity.toFixed(3)})`,
          );
          if (argv.store) emitText('  (Stage A result stored as recommendation-issued event)');
        }
      },
    )
    .command(
      'coverage',
      'Report Stage A coverage across the catalog (target ≥40% per RFC-0035 AC#6).',
      (y) =>
        y.option('format', {
          type: 'string',
          choices: ['json', 'text'] as const,
          default: 'text' as const,
        }),
      async (argv) => {
        const { computeStageACoverage, STAGE_A_COVERAGE_TARGET } =
          await import('../decisions/stage-a.js');
        const { buildDependencyGraph } = await import('../deps/dependency-graph.js');
        const { isCompositionEnabled } = await import('../deps/snapshot.js');

        const workDir = String(argv['work-dir']);
        if (!isDecisionCatalogEnabled()) {
          warnToStderr(decisionCatalogDisabledMessage());
          if (String(argv.format) === 'json') {
            emit({ ok: true, enabled: false, coverage: null });
          } else {
            emitText('(decision catalog feature flag is off — no decisions)');
          }
          return;
        }

        const { decisions } = listDecisions({ workDir });

        let graph: ReturnType<typeof buildDependencyGraph> | undefined;
        if (isCompositionEnabled()) {
          try {
            graph = buildDependencyGraph({ workDir });
          } catch {
            warnToStderr('[coverage] dep-graph unavailable — blast-radius defaults to zeros');
          }
        }

        const coverage = computeStageACoverage(decisions, { graph, workDir });

        if (String(argv.format) === 'json') {
          emit({
            ok: true,
            enabled: true,
            coverage,
            target: STAGE_A_COVERAGE_TARGET,
          });
        } else {
          emitText(`Stage A coverage: ${coverage.resolvedByStageA}/${coverage.totalDecisions}`);
          emitText(`  rate:   ${(coverage.coverageRate * 100).toFixed(1)}%`);
          emitText(`  target: ≥${(STAGE_A_COVERAGE_TARGET * 100).toFixed(0)}%`);
          emitText(`  meets target: ${coverage.meetsTarget ? 'yes' : 'no'}`);
        }
      },
    )
    .command(
      'operator-digest',
      'AISDLC-703 — list decisions made since the last digest (class, chosen option, rationale, how to reverse) plus timeboxed decisions still inside their window. Read-only unless --mark.',
      (y) =>
        y
          .option('since', {
            type: 'string',
            description: 'ISO timestamp cutoff (default: last --mark, else 24h ago)',
          })
          .option('mark', {
            type: 'boolean',
            default: false,
            description: 'Record now as the last-digest time after printing',
          })
          .option('format', {
            type: 'string',
            choices: ['markdown', 'json'] as const,
            default: 'markdown' as const,
          }),
      async (argv) => {
        const { classifyHumanAttention, fetchHumanAttentionPrs } =
          await import('../hierarchy/human-attention.js');
        const { attachSpend, renderOperatorDigestMarkdown, runOperatorDigest } =
          await import('../decisions/operator-digest.js');

        const workDir = String(argv['work-dir']);
        const digest = runOperatorDigest({
          workDir,
          ...(typeof argv.since === 'string' ? { since: argv.since } : {}),
          mark: Boolean(argv.mark),
          humanPrs: (now) => {
            const prs = fetchHumanAttentionPrs(
              createSystemRunner(),
              workDir,
              joinPath(workDir, DEFAULT_BOARD_DIR),
            );
            return classifyHumanAttention(prs ?? [], now);
          },
        });
        await attachSpend(digest, workDir);
        if (String(argv.format) === 'json') {
          emit({ ok: true, digest });
        } else {
          process.stdout.write(renderOperatorDigestMarkdown(digest));
        }
      },
    )
    .command(
      'digest-review',
      'AISDLC-1446 — act on one entry of a delivered operator digest report: --action ok marks it reviewed; --action reverse answers the decision with another option (or, for an already-decided denial, messages the session and labels the gate log) and marks it vetoed only when every step succeeded.',
      (y) =>
        y
          .option('report', { type: 'string', demandOption: true, describe: 'Report JSON path.' })
          .option('entry', { type: 'string', demandOption: true, describe: 'Entry id.' })
          .option('action', {
            type: 'string',
            choices: ['reverse', 'ok'] as const,
            demandOption: true,
          })
          .option('option', { type: 'string', describe: 'Option a reverse picks.' }),
      async (argv) => {
        const { reviewDigestEntry } = await import('../decisions/digest-delivery.js');

        let entry;
        try {
          entry = reviewDigestEntry({
            reportJson: String(argv.report),
            entryId: String(argv.entry),
            action: argv.action === 'ok' ? 'ok' : 'reverse',
            ...(typeof argv.option === 'string' ? { optionId: argv.option } : {}),
          });
        } catch (e) {
          return fail((e as Error).message);
        }
        emitText(`${entry.id}: ${entry.status}`);
        for (const st of entry.steps ?? []) {
          emitText(`  ${st.ok ? 'done' : 'FAILED'} ${st.step}${st.detail ? `: ${st.detail}` : ''}`);
        }
        if (entry.status === 'veto-failed') process.exitCode = 1;
      },
    )
    .command(
      'digest-status',
      'AISDLC-1446 — print `N delivered, none reviewed` when delivered digest entries wait for review; print nothing otherwise.',
      (y) => y,
      async (argv) => {
        const { digestReviewLine } = await import('../decisions/digest-delivery.js');

        const line = digestReviewLine(String(argv['work-dir']));
        if (line) emitText(line);
      },
    )
    .command(
      'score-c <id>',
      'Run Stage C LLM evaluation on a decision (RFC-0035 Phase 5 / AISDLC-289). Defaults to dry-run; pass --store to persist + --auto-apply to fire the auto-apply path for reversible decisions that meet the confidence threshold.',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id (DEC-NNNN).',
          })
          .option('store', {
            type: 'boolean',
            default: false,
            describe:
              'Emit a stage-c-completed event to persist the Stage C result on the Decision record.',
          })
          .option('auto-apply', {
            type: 'boolean',
            default: false,
            describe:
              'When the recommendation meets the threshold AND the decision is reversible, also emit operator-answered (by: framework). Implies --store.',
          })
          .option('force', {
            type: 'boolean',
            default: false,
            describe:
              'Bypass the §5.3 mid-band fire guard so Stage C runs even when Stage B already resolved the decision.',
          })
          .option('threshold', {
            type: 'number',
            describe:
              'Per-call confidence threshold override [0,1]. Default: decisions-config.yaml or 0.7.',
          })
          .option('model', {
            type: 'string',
            describe: 'Model override (e.g. haiku, or a pinned model id).',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const {
          isStageCAutoApplyEligible,
          makeStageCAutoApplyAnsweredEvent,
          makeStageCCompletedEvent,
          resolveStageCRuntimeConfig,
          runStageC,
        } = await import('../decisions/stage-c.js');
        const { loadDecisionsConfig } = await import('../decisions/decisions-config.js');
        const { judgeStageA, judgeStageBSignals, DECISION_JUDGMENT_SOURCE_KIND } =
          await import('../decisions/judged.js');
        const { runStageBWithJudgment } = await import('../decisions/stage-b.js');
        const { createJudgmentRunner } = await import('../judgment/runner.js');
        const { buildDependencyGraph } = await import('../deps/dependency-graph.js');
        const { isCompositionEnabled } = await import('../deps/snapshot.js');
        const { recordEvents } = await import('./decisions-record.js');

        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        if (!/^DEC-\d{4,}$/.test(id)) {
          fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        }
        if (!isDecisionCatalogEnabled()) {
          warnToStderr(decisionCatalogDisabledMessage());
          if (String(argv.format) === 'json') {
            emit({ ok: true, enabled: false, stageC: null });
          } else {
            emitText('(decision catalog feature flag is off — no decisions)');
          }
          return;
        }

        const decision = projectDecision(id, { workDir });
        if (decision === null) {
          fail(`decision not found: ${id}`);
        }

        // Compute Stage A + Stage B so the mid-band guard has a real
        // composite score to check against. This mirrors the orchestrator's
        // production flow: A → B → C if mid-band.
        const { decisions: allOpen } = listDecisions({ workDir });
        const openDecisions = allOpen.filter((d) => d.metadata.id !== id);
        let graph: ReturnType<typeof buildDependencyGraph> | undefined;
        if (isCompositionEnabled()) {
          try {
            graph = buildDependencyGraph({ workDir });
          } catch {
            warnToStderr('[score-c] dep-graph unavailable — blast-radius defaults to zeros');
          }
        }
        // Decision text is judged as untrusted (see DECISION_JUDGMENT_SOURCE_KIND): a
        // subagent-escalation decision can carry text from an external contributor's issue,
        // so permissive outcomes are escalated, not acted on. Do not switch this back to
        // 'backlog'. Every judgment consulted here also cannot reduce review (see their
        // reducesReview rationales).
        const runner = createJudgmentRunner({ workDir });
        const judged = await judgeStageA(decision, openDecisions, runner, {
          sourceKind: DECISION_JUDGMENT_SOURCE_KIND,
        });
        const signals = await judgeStageBSignals(decision, workDir, runner, {
          sourceKind: DECISION_JUDGMENT_SOURCE_KIND,
        });
        // The Stage C band, auto-apply and the framework route read ONLY the baseline
        // (`stageB`, no judged input). The judged composite is shown, never gated on.
        const pair = runStageBWithJudgment({
          decision,
          stageAInput: { decision, openDecisions, graph, workDir },
          ...(judged ? { judgedStageA: judged } : {}),
          ...(signals ? { signals } : {}),
          ...(runner ? { judgmentConsulted: true } : {}),
        });
        const stageB = pair.gating;
        // Shown only when the layer contributed something, so the unconfigured output is unchanged.
        const judgedCompositeScore =
          pair.judged === pair.gating ? undefined : pair.judgedCompositeScore;

        // CLI requires no real invoker by design — the CLI is a dry-run
        // surface for operators inspecting "what would Stage C say?". The
        // substrate falls open to a `pending` sentinel which the operator
        // can read as "no LLM wired up". Production callers (the
        // orchestrator) inject a real invoker via the library API.
        const loaded = loadDecisionsConfig({ workDir });
        const { threshold: configThreshold } = resolveStageCRuntimeConfig(loaded);
        const effectiveThreshold =
          typeof argv.threshold === 'number' ? Number(argv.threshold) : configThreshold;

        const result = await runStageC({
          decision,
          stageB,
          workDir,
          forceFire: Boolean(argv.force),
          threshold: effectiveThreshold,
          ...(typeof argv.model === 'string' && argv.model ? { model: String(argv.model) } : {}),
        });

        if (!result.fired) {
          if (String(argv.format) === 'json') {
            emit({
              ok: true,
              enabled: true,
              fired: false,
              skipReason: result.skipReason,
              stageBCompositeScore: stageB.compositeScore,
              ...(judgedCompositeScore !== undefined ? { judgedCompositeScore } : {}),
            });
          } else {
            emitText(`Stage C did not fire for ${id}`);
            emitText(`  reason:                ${result.skipReason}`);
            emitText(`  stage-b composite:     ${stageB.compositeScore.toFixed(3)}`);
            if (judgedCompositeScore !== undefined) {
              emitText(
                `  judged composite:      ${judgedCompositeScore.toFixed(3)} (display only)`,
              );
            }
            emitText(`  mid-band:              [0.4, 0.7) — pass --force to bypass for spot-check`);
          }
          return;
        }

        const stageC = result.stageC!;
        const autoApply = Boolean(argv['auto-apply']);
        const shouldStore = Boolean(argv.store) || autoApply;
        const autoApplyEligible = autoApply && isStageCAutoApplyEligible(decision, stageC);

        if (shouldStore) {
          const stageCEvent = makeStageCCompletedEvent({
            decisionId: id,
            stageC,
            autoApplied: autoApplyEligible,
          });
          const stageCEvents: DecisionEvent[] = [stageCEvent];
          if (autoApplyEligible) {
            const answeredEvent = makeStageCAutoApplyAnsweredEvent({
              decisionId: id,
              chosenOptionId: stageC.recommendation.optionId,
              rationale: stageC.recommendation.rationale,
            });
            stageCEvents.push(answeredEvent);
          }
          recordEvents(argv, workDir, id, stageCEvents);
        }

        if (String(argv.format) === 'json') {
          emit({
            ok: true,
            enabled: true,
            fired: true,
            stageC,
            stored: shouldStore,
            autoApplied: autoApplyEligible,
            stageBCompositeScore: stageB.compositeScore,
            ...(judgedCompositeScore !== undefined ? { judgedCompositeScore } : {}),
          });
        } else {
          emitText(`Stage C result for ${id}`);
          emitText(
            `  fired:               yes (stage-b composite ${stageB.compositeScore.toFixed(3)})`,
          );
          if (judgedCompositeScore !== undefined) {
            emitText(`  judged composite:    ${judgedCompositeScore.toFixed(3)} (display only)`);
          }
          emitText(`  recommendation:      ${stageC.recommendation.optionId}`);
          emitText(`  confidence:          ${stageC.recommendation.confidence.toFixed(3)}`);
          emitText(`  threshold:           ${stageC.effectiveThreshold.toFixed(3)}`);
          emitText(`  meets threshold:     ${stageC.metBehindThreshold}`);
          emitText(`  llm-answer-eligible: ${stageC.llmAnswerEligible}`);
          emitText(`  model:               ${stageC.model}`);
          emitText(`  reversible:          ${decision.spec.reversible !== false}`);
          if (stageC.error) emitText(`  error:               ${stageC.error}`);
          emitText(`  rationale:           ${stageC.recommendation.rationale}`);
          if (shouldStore) {
            emitText(`  (stage-c-completed event persisted)`);
            if (autoApplyEligible) {
              emitText(
                `  (operator-answered event by:framework persisted — override window: ${resolveStageCRuntimeConfig(loaded).overrideWindowHours}h)`,
              );
            }
          }
        }
      },
    )
    .command(
      'graph <id>',
      'RFC-0035 Phase 10 (AISDLC-294) — render the sub-decision graph for a decision. `--format mermaid` (default) emits the raw flowchart source for inclusion in markdown / web surfaces; `--format html` emits a standalone HTML page with the Mermaid CDN renderer embedded so operators can open it in a browser.',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id (DEC-NNNN).',
          })
          .option('format', {
            type: 'string',
            choices: ['mermaid', 'html', 'json'] as const,
            default: 'mermaid' as const,
          }),
      async (argv) => {
        const workDir = String(argv['work-dir']);
        const id = String(argv.id);
        if (!/^DEC-\d{4,}$/.test(id)) {
          fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        }
        if (!isDecisionCatalogEnabled()) {
          warnToStderr(decisionCatalogDisabledMessage());
          if (String(argv.format) === 'json') {
            emit({ ok: true, enabled: false, graph: null });
          } else {
            emitText('(decision catalog feature flag is off — no decisions)');
          }
          return;
        }
        const decision = projectDecision(id, { workDir });
        if (decision === null) {
          fail(`decision not found: ${id}`);
        }
        const evaluation = decision!.status.evaluation as
          { stageC?: import('../decisions/index.js').StageCOutput } | undefined;
        const stageC = evaluation?.stageC;
        const graph = buildSubDecisionGraph(decision!, stageC);
        const mermaid = renderSubDecisionGraphMermaid(graph, id);

        if (String(argv.format) === 'json') {
          emit({ ok: true, enabled: true, decisionId: id, graph, mermaid });
          return;
        }
        if (mermaid === null) {
          emitText(`(no sub-decisions declared or implied for ${id} — empty graph)`);
          return;
        }
        if (String(argv.format) === 'html') {
          const html = renderSubDecisionGraphHtml(graph, id);
          process.stdout.write(html ?? '');
          return;
        }
        process.stdout.write(mermaid + '\n');
      },
    )
    .command(
      'research <id>',
      'RFC-0035 Phase 10 (AISDLC-294) — list / read persisted research-subagent findings for a decision. The framework writes findings under .ai-sdlc/_decisions/research/<DEC>-<ts>.md when Stage C confidence falls below the configured threshold AND an invoker is wired up. This subcommand only READS — it does NOT spawn a subagent (no transport baked into the CLI; production wires the invoker via the library API).',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id (DEC-NNNN).',
          })
          .option('format', {
            type: 'string',
            choices: ['text', 'json'] as const,
            default: 'text' as const,
          })
          .option('gate', {
            type: 'boolean',
            default: false,
            describe:
              'Report the gate decision (would the framework invoke?) based on the current Stage C output + configured threshold. Does not spawn the subagent.',
          }),
      async (argv) => {
        const { loadDecisionsConfig } = await import('../decisions/decisions-config.js');

        const workDir = String(argv['work-dir']);
        const id = String(argv.id);
        if (!/^DEC-\d{4,}$/.test(id)) {
          fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        }
        if (!isDecisionCatalogEnabled()) {
          warnToStderr(decisionCatalogDisabledMessage());
          if (String(argv.format) === 'json') {
            emit({ ok: true, enabled: false, artifacts: [], gate: null });
          } else {
            emitText('(decision catalog feature flag is off — no decisions)');
          }
          return;
        }
        const decision = projectDecision(id, { workDir });
        if (decision === null) {
          fail(`decision not found: ${id}`);
        }
        const artifacts = readResearchArtifacts(workDir, id);

        let gateResult: ReturnType<typeof shouldInvokeResearchSubagent> | null = null;
        let effectiveThreshold: number | null = null;
        if (argv.gate) {
          const loaded = loadDecisionsConfig({ workDir });
          effectiveThreshold = resolveResearchSubagentThreshold(loaded);
          const evaluation = decision!.status.evaluation as
            { stageC?: import('../decisions/index.js').StageCOutput } | undefined;
          gateResult = shouldInvokeResearchSubagent({
            stageC: evaluation?.stageC ?? null,
            threshold: effectiveThreshold,
          });
        }

        if (String(argv.format) === 'json') {
          emit({
            ok: true,
            enabled: true,
            decisionId: id,
            artifacts,
            ...(argv.gate ? { gate: gateResult, effectiveThreshold } : {}),
          });
          return;
        }
        if (argv.gate && gateResult) {
          emitText(`Research-subagent gate for ${id}`);
          emitText(`  threshold:           ${effectiveThreshold?.toFixed(3) ?? 'n/a'}`);
          emitText(`  observedConfidence:  ${gateResult.observedConfidence?.toFixed(3) ?? 'n/a'}`);
          emitText(`  invoke:              ${gateResult.invoke}`);
          if (gateResult.skipReason) emitText(`  skipReason:          ${gateResult.skipReason}`);
          emitText('');
        }
        if (artifacts.length === 0) {
          emitText(`(no research findings persisted for ${id})`);
          return;
        }
        emitText(`Research findings for ${id} (${artifacts.length} artifact(s)):`);
        emitText('');
        for (const a of artifacts) {
          emitText(`--- ${a.timestamp} (${a.path}) ---`);
          emitText(a.findingsMarkdown.trimEnd());
          emitText('');
        }
      },
    )
    .command(
      'summary <id>',
      'RFC-0035 Phase 10 (AISDLC-294) — read the persisted NotebookLM-style summary for a decision (gated on AI_SDLC_DECISION_NOTEBOOK_SUMMARIES feature flag). Read-only: does NOT generate; production wires `runNotebookSummary()` from the library API.',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id (DEC-NNNN).',
          })
          .option('format', {
            type: 'string',
            choices: ['text', 'json'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const workDir = String(argv['work-dir']);
        const id = String(argv.id);
        if (!/^DEC-\d{4,}$/.test(id)) {
          fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        }
        if (!isDecisionCatalogEnabled()) {
          warnToStderr(decisionCatalogDisabledMessage());
          if (String(argv.format) === 'json') {
            emit({ ok: true, enabled: false, summary: null });
          } else {
            emitText('(decision catalog feature flag is off — no decisions)');
          }
          return;
        }
        if (!isNotebookSummariesEnabled()) {
          warnToStderr(notebookSummariesDisabledMessage());
        }
        const decision = projectDecision(id, { workDir });
        if (decision === null) {
          fail(`decision not found: ${id}`);
        }
        const summary = readNotebookSummary(workDir, id);
        if (String(argv.format) === 'json') {
          emit({
            ok: true,
            enabled: true,
            notebookSummariesEnabled: isNotebookSummariesEnabled(),
            decisionId: id,
            summary,
          });
          return;
        }
        if (summary === null) {
          emitText(`(no notebook summary persisted for ${id})`);
          return;
        }
        emitText(`Notebook summary for ${id}`);
        emitText(`  (path: ${summary.path})`);
        emitText('');
        emitText(summary.summaryMarkdown.trimEnd());
      },
    )
    .command(
      'answer <id> <optionId>',
      'Resolve a decision by picking an option (operator-answer path).',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id (DEC-NNNN).',
          })
          .positional('optionId', {
            type: 'string',
            demandOption: true,
            describe: "The option id to pick (must be one of the decision's declared option ids).",
          })
          .option('rationale', {
            type: 'string',
            describe: 'Why this option was chosen (required, audited; AISDLC-1405).',
          })
          .option('by', {
            type: 'string',
            describe: 'Who answered: operator identifier or session name (required; AISDLC-1405).',
          })
          .option('operator-prompt', {
            type: 'string',
            describe:
              'AISDLC-1612 — uuid of the message the operator sent to this session (typed, accepted suggestion or sent mid-turn; also from before a /clear) that delegates an operator answer (with --by operator and --quote).',
          })
          .option('quote', {
            type: 'string',
            describe:
              'AISDLC-1612 — at least 3 words of that message, or the whole message; checked against the transcript and stored.',
          })
          .option('evidence', {
            type: 'string',
            describe:
              'AISDLC-1452 — passing evidence ledger for this decision. Without it the recorded .ai-sdlc/decisions/evidence/DEC-NNNN.json is used: the local copy, else origin/main, else the open add filing branch (AISDLC-1500). A supplied ledger is stored there (in the filing PR with --file). Not needed for a late-pr alarm the dispatch tick opened (AISDLC-1840).',
          })
          .option('draft', {
            type: 'string',
            describe:
              'AISDLC-1664 — path of the draft the ledger covers (same hash); stored in the ledger and shown on the Decisions screen.',
          })
          .option('structure', { type: 'string', describe: STRUCTURE_DESCRIBE })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { answerDecision } = await import('./decisions-answer.js');
        const { recordEvents } = await import('./decisions-record.js');

        // AISDLC-1579: a filing branch without a PR never lands; refuse before any push.
        if (argv.file && !argv.pr) fail(ANSWER_FILE_NEEDS_PR);
        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        const optionId = String(argv.optionId);
        const recorded = answerDecision({
          projectRoot: String(argv['work-dir']),
          writeRoot: workDir,
          decisionId: id,
          optionId,
          ...(typeof argv.by === 'string' ? { by: argv.by } : {}),
          ...(typeof argv.rationale === 'string' ? { rationale: argv.rationale } : {}),
          ...(typeof argv.evidence === 'string' ? { evidence: argv.evidence } : {}),
          ...(typeof argv.draft === 'string' ? { draft: argv.draft } : {}),
          ...(typeof argv.structure === 'string' ? { structure: argv.structure } : {}),
          // AISDLC-1161 (AC-2): under --file the decision may exist only on origin/main;
          // fileDecision then validates option and duplicate pair against origin/main.
          allowMissingDecision: Boolean(argv.file),
          verifyClaim: true,
          ...(argv['operator-prompt'] !== undefined || argv.quote !== undefined
            ? {
                operatorPrompt: {
                  ...(typeof argv['operator-prompt'] === 'string'
                    ? { uuid: argv['operator-prompt'] }
                    : {}),
                  ...(typeof argv.quote === 'string' ? { quote: argv.quote } : {}),
                },
              }
            : {}),
          chain: await loadChain(),
          record: (events, files) => {
            const r = recordEvents(argv, workDir, id, events, true, files);
            const [ledger] = files;
            if (ledger && !argv.file) {
              storeLedgerLocally(workDir, id, ledger.content, String(argv['work-dir']));
            }
            return r;
          },
        });
        if (!recorded.ok) fail(recorded.reason);
        const after = recorded.unblocked === undefined ? undefined : recorded;

        if (String(argv.format) === 'json') {
          emit({
            ok: true,
            decisionId: id,
            chosenOptionId: optionId,
            ...(recorded.noPrBranch ? { branchWithoutPr: recorded.noPrBranch } : {}),
            ...(after ? { unblocked: after.unblocked, notified: after.notified } : {}),
          });
        } else {
          // AISDLC-1499: "answered" only when an open PR, main or the local store carries it.
          emitText(
            recorded.noPrBranch
              ? `answer pushed without a PR: ${id} → ${optionId} on ${recorded.noPrBranch}; open a PR to land it`
              : `decision answered: ${id} → ${optionId}`,
          );
          if (after?.unblocked) emitText('  parked task returned to the queue');
          if (typeof argv.rationale === 'string' && argv.rationale) {
            emitText(`  rationale: ${argv.rationale}`);
          }
        }
      },
    )
    .command(
      'promote-expired',
      'RFC-0051 — move every escalated decision whose tier timebox has lapsed up one tier (operational to design, design to operator) and notify the new tier. The operator tier is terminal; silence never resolves a decision. Run from the dispatch loop.',
      (y) =>
        y
          .option('dry-run', {
            type: 'boolean',
            default: false,
            describe: 'Report what would move without writing events or sending messages.',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { persistDecisionLog } = await import('../decisions/remote-persist.js');
        const { promoteExpiredDecisions } = await import('../decisions/escalation-chain.js');

        const workDir = String(argv['work-dir']);
        if (!isDecisionCatalogEnabled()) {
          warnToStderr(decisionCatalogDisabledMessage());
          if (String(argv.format) === 'json') emit({ ok: true, enabled: false, promoted: [] });
          return;
        }
        const dryRun = argv['dry-run'] === true;
        const promoted = promoteExpiredDecisions(await loadChain().then((c) => () => c(workDir)), {
          workDir,
          dryRun,
          persist: () => persistDecisionLog({ workDir }),
        });
        if (String(argv.format) === 'json') {
          emit({ ok: true, dryRun, promoted });
        } else if (promoted.length === 0) {
          emitText('no escalated decision is past its tier timebox');
        } else {
          for (const p of promoted) {
            emitText(
              `${dryRun ? 'would move' : 'moved'} ${p.decisionId}: ${p.fromTier} -> ${p.toTier}`,
            );
          }
        }
      },
    )
    .command(
      'resolve <id>',
      'AISDLC-463 — operator-driven resolution. Pick an option with --option, recording resolver + chosen option + optional --rationale + surfacing context (--context-ref / --surfacing-agent) as an `operator-answered` audit event. Refuses an already-resolved/archived decision.',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id (DEC-NNNN).',
          })
          .option('option', {
            type: 'string',
            demandOption: true,
            describe: "The option id to pick (must be one of the decision's declared option ids).",
          })
          .option('rationale', {
            type: 'string',
            describe: 'Why this option was chosen (required, audited; AISDLC-1405).',
          })
          .option('by', {
            type: 'string',
            describe:
              'Resolver identifier (operator email / login or session name). Recorded as the audit actor (required; AISDLC-1405).',
          })
          .option('context-ref', {
            type: 'string',
            describe:
              'AISDLC-463 — surfacing-context backlink (PR url / `pr:N` / task id). Falls back to the decision spec contextRef when omitted.',
          })
          .option('surfacing-agent', {
            type: 'string',
            describe:
              'AISDLC-463 — the agent / surface that raised the decision, where known. Recorded for audit completeness.',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { recordEvents } = await import('./decisions-record.js');

        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        const optionId = String(argv.option);
        if (!/^DEC-\d{4,}$/.test(id)) {
          fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        }
        requireAnswerAttribution(argv.by, argv.rationale);
        if (!isDecisionCatalogEnabled()) {
          fail(
            decisionCatalogDisabledMessage() +
              '\n[cli-decisions] resolve: refusing to mutate the event log while the flag is off.',
          );
        }
        const decision = projectDecision(id, { workDir });
        if (decision === null) fail(`decision not found: ${id}`);
        // Refuse to re-resolve a terminal-state decision (AC#3).
        const lc = decision!.status.lifecycle;
        if (isClosedLifecycle(lc)) {
          fail(
            `${id} is already ${lc} — refusing to resolve. (answered option: ${decision!.status.answeredOptionId ?? '(none)'})`,
          );
        }
        if (!decision!.spec.options.some((o) => o.id === optionId)) {
          fail(
            `option "${optionId}" is not declared on ${id} — valid options: ${decision!.spec.options.map((o) => o.id).join(', ')}`,
          );
        }

        // AC#7 — capture surfacing context. The --context-ref override falls
        // back to the decision's authored spec.contextRef so the audit trail
        // always backlinks to what raised the decision.
        const contextRef =
          typeof argv['context-ref'] === 'string' && argv['context-ref']
            ? String(argv['context-ref'])
            : decision!.spec.contextRef;

        const evt = makeOperatorAnsweredEvent({
          decisionId: id,
          chosenOptionId: optionId,
          ...(typeof argv.rationale === 'string' ? { rationale: String(argv.rationale) } : {}),
          ...(contextRef !== undefined ? { contextRef } : {}),
          ...(typeof argv['surfacing-agent'] === 'string' && argv['surfacing-agent']
            ? { surfacingAgent: String(argv['surfacing-agent']) }
            : {}),
          ...(typeof argv.by === 'string' ? { by: String(argv.by) } : {}),
        });
        recordEvents(argv, workDir, evt.decisionId, [evt]);

        if (String(argv.format) === 'json') {
          emit({
            ok: true,
            decisionId: id,
            chosenOptionId: optionId,
            resolver: typeof argv.by === 'string' ? String(argv.by) : null,
            ...(contextRef !== undefined ? { contextRef } : {}),
            ...(typeof argv['surfacing-agent'] === 'string' && argv['surfacing-agent']
              ? { surfacingAgent: String(argv['surfacing-agent']) }
              : {}),
          });
        } else {
          emitText(`decision resolved: ${id} → ${optionId}`);
          if (typeof argv.by === 'string' && argv.by) emitText(`  resolver:  ${argv.by}`);
          if (typeof argv.rationale === 'string' && argv.rationale) {
            emitText(`  rationale: ${argv.rationale}`);
          }
          if (contextRef !== undefined) emitText(`  context:   ${contextRef}`);
          if (typeof argv['surfacing-agent'] === 'string' && argv['surfacing-agent']) {
            emitText(`  surfacing: ${argv['surfacing-agent']}`);
          }
        }
      },
    )
    .command(
      'supersede <id>',
      'AISDLC-1162 — close a decision overruled by a later one without recording any of its own options as chosen. Appends a `superseded` event. Refuses an answered/archived/superseded target, an unknown --by, and --by equal to <id>.',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id to close (DEC-NNNN).',
          })
          .option('by', {
            type: 'string',
            demandOption: true,
            describe: 'The decision that overruled it (DEC-NNNN).',
          })
          .option('reason', {
            type: 'string',
            demandOption: true,
            describe: 'Why the decision is superseded (audited).',
          })
          .option('actor', {
            type: 'string',
            describe: 'Actor identifier recorded on the event.',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { recordEvents } = await import('./decisions-record.js');

        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        const by = String(argv.by);
        const reason = String(argv.reason ?? '');
        if (!/^DEC-\d{4,}$/.test(id)) fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        if (!/^DEC-\d{4,}$/.test(by)) fail(`invalid --by decision id: ${by} — expected DEC-NNNN`);
        if (reason.trim().length === 0) fail('--reason must be non-empty');
        if (!isDecisionCatalogEnabled()) {
          fail(
            decisionCatalogDisabledMessage() +
              '\n[cli-decisions] supersede: refusing to mutate the event log while the flag is off.',
          );
        }
        if (id === by) fail(`${id} cannot supersede itself (--by equals the target)`);
        const decision = projectDecision(id, { workDir });
        if (decision === null) fail(`decision not found: ${id}`);
        // AISDLC-1405 / AISDLC-1576: closed decisions stay closed; an answered one needs a
        // superseding decision answered with at least its authority.
        const supBy = projectDecision(by, { workDir });
        const refusal = supersedeRefusal(decision!, supBy, isUnattributedFallbackAnswer);
        if (refusal) fail(refusal);
        if (
          decision!.status.lifecycle === 'answered' &&
          answerAuthority(decision!.status.answeredBy) > (await callerAuthority(workDir))
        ) {
          fail(
            `${id} was answered by ${decision!.status.answeredBy ?? 'unknown'}, which outranks the calling session; only that authority can supersede it (authority order: operator above planner above every other role)`,
          );
        }
        if (supBy === null) fail(`--by decision not found: ${by}`);
        const evt = makeSupersededEvent({
          decisionId: id,
          supersededBy: by,
          reason,
          ...(typeof argv.actor === 'string' ? { by: String(argv.actor) } : {}),
        });
        recordEvents(argv, workDir, id, [evt]);
        if (String(argv.format) === 'json') {
          emit({ ok: true, decisionId: id, supersededBy: by, reason });
        } else {
          emitText(`decision superseded: ${id} -> ${by}`);
        }
      },
    )
    .command(
      'withdraw <id>',
      'AISDLC-1501 — close a moot decision: one that no longer needs answering and that no later decision overruled. Appends a `decision-withdrawn` event. Refuses an answered/archived/superseded/withdrawn target and an unknown id. A task parked on the decision is not returned to the queue.',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id to close (DEC-NNNN).',
          })
          .option('reason', {
            type: 'string',
            demandOption: true,
            describe: 'Why the decision no longer needs answering (audited).',
          })
          .option('actor', {
            type: 'string',
            demandOption: true,
            describe: 'Who withdrew it: operator identifier or session name (audited).',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { recordEvents } = await import('./decisions-record.js');

        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        const reason = String(argv.reason).trim();
        const actor = String(argv.actor).trim();
        if (!/^DEC-\d{4,}$/.test(id)) fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        if (reason === '') fail('--reason must be non-empty');
        if (actor === '') fail('--actor must be non-empty');
        if (!isDecisionCatalogEnabled()) {
          fail(
            decisionCatalogDisabledMessage() +
              '\n[cli-decisions] withdraw: refusing to mutate the event log while the flag is off.',
          );
        }
        const decision = projectDecision(id, { workDir });
        // Under --file the decision may exist only on origin/main or on its open add
        // filing branch; fileDecision then checks its existence and state there.
        if (decision === null && !argv.file) fail(`decision not found: ${id}`);
        const lc = decision?.status.lifecycle;
        if (lc !== undefined && isClosedLifecycle(lc)) {
          fail(`${id} is already ${lc} — refusing to withdraw.`);
        }
        const evt = makeDecisionWithdrawnEvent({ decisionId: id, reason, by: actor });
        recordEvents(argv, workDir, id, [evt]);
        if (String(argv.format) === 'json') {
          emit({ ok: true, decisionId: id, reason, actor });
        } else {
          emitText(`decision withdrawn: ${id}`);
          emitText(`  reason: ${reason}`);
        }
      },
    )
    .command(
      'kpi-ack <id>',
      'AISDLC-1533 — the owner of a KPI breach episode (a decision with scope `kpi:<name>`) records its cause, from the fixed list, and the mitigations taken or queued. Appends a `kpi-acknowledged` event whose time is the acknowledgement time. Refuses an unknown cause, `other` without --cause-text, no mitigation, an unknown id and a decision that is not a KPI episode.',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Episode decision id (DEC-NNNN).',
          })
          .option('cause', {
            type: 'string',
            demandOption: true,
            describe: `Cause: ${KPI_CAUSES.join(', ')}.`,
          })
          .option('cause-text', {
            type: 'string',
            describe: 'Free text; required when --cause is other.',
          })
          .option('mitigation', {
            type: 'string',
            array: true,
            demandOption: true,
            describe: 'A mitigation taken or queued; repeat the flag for several.',
          })
          .option('actor', {
            type: 'string',
            default: 'operator-dispatch',
            describe: 'Who records it: the KPI owner (audited).',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { recordEvents } = await import('./decisions-record.js');

        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        const cause = String(argv.cause);
        const causeText = typeof argv['cause-text'] === 'string' ? argv['cause-text'].trim() : '';
        const mitigations = ((argv.mitigation as string[] | undefined) ?? [])
          .map((m) => String(m).trim())
          .filter((m) => m !== '');
        const actor = String(argv.actor).trim();
        if (!/^DEC-\d{4,}$/.test(id)) fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        const problem = kpiCauseProblem(cause, causeText);
        if (problem) fail(problem);
        if (mitigations.length === 0) fail('at least one --mitigation is required');
        if (actor === '') fail('--actor must be non-empty');
        if (!isDecisionCatalogEnabled()) {
          fail(
            decisionCatalogDisabledMessage() +
              '\n[cli-decisions] kpi-ack: refusing to mutate the event log while the flag is off.',
          );
        }
        const decision = projectDecision(id, { workDir });
        if (decision === null) fail(`decision not found: ${id}`);
        if (!decision!.metadata.scope.startsWith('kpi:')) {
          fail(`${id} is not a KPI episode (scope ${decision!.metadata.scope})`);
        }
        const evt = makeKpiAcknowledgedEvent({
          decisionId: id,
          cause,
          ...(causeText ? { causeText } : {}),
          mitigations,
          by: actor,
        });
        recordEvents(argv, workDir, id, [evt], true);
        if (String(argv.format) === 'json') {
          emit({ ok: true, decisionId: id, cause, mitigations, actor, at: evt.ts });
        } else {
          emitText(`episode acknowledged: ${id} cause ${cause}`);
          for (const m of mitigations) emitText(`  mitigation: ${m}`);
        }
      },
    )
    .command(
      'kpi-mitigate <id>',
      'AISDLC-1534 — dispatch takes one of the two actions it may take alone on an open KPI breach episode, and records it with the PRs it touched: `reorder-repair-queue` (--pull, repeatable: the oldest stuck task PRs go first while the episode is open) or `rerun-failed-check` (--pull and --head: re-runs the failed required check once per PR head; refused for a second try on the head and when the cause is external-dependency).',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Episode id (DEC-NNNN).',
          })
          .option('action', {
            type: 'string',
            demandOption: true,
            describe: `Action: ${MITIGATION_ACTIONS.join(', ')}.`,
          })
          .option('pull', {
            type: 'number',
            array: true,
            demandOption: true,
            describe: 'PR number the action touches; repeat for several.',
          })
          .option('head', { type: 'string', describe: 'PR head sha (rerun-failed-check only).' })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { persistDecisionLog } = await import('../decisions/remote-persist.js');

        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        if (!/^DEC-\d{4,}$/.test(id)) fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        if (!isDecisionCatalogEnabled()) fail(decisionCatalogDisabledMessage());
        const prs = ((argv.pull as number[] | undefined) ?? []).filter((n) => Number.isInteger(n));
        const head = typeof argv.head === 'string' ? argv.head.trim() : '';
        const base = { workDir, episodeId: id, prs, ...(head ? { headSha: head } : {}) };
        const action = String(argv.action);
        const r =
          action === 'rerun-failed-check' && prs.length === 1 && head
            ? rerunFailedCheck(
                { workDir, episodeId: id, pr: prs[0] as number, headSha: head },
                createSystemRunner(),
                process.cwd(),
              )
            : recordMitigationAction({ ...base, action });
        if (!r.ok) fail(r.reason);
        persistDecisionLog({ workDir });
        if (String(argv.format) === 'json')
          emit({ ok: true, decisionId: id, action, prs: r.event.prs });
        else emitText(`episode ${id}: ${action} recorded for ${r.event.prs.join(', ')}`);
      },
    )
    .command(
      'kpi-request <id>',
      'AISDLC-1534 — dispatch asks the planner, in the episode record, to `split` or `reprioritise` tasks, or to `pause` claims (the planner may set the board hold with the episode id in its reason; dispatch never does). The request is delivered to the planner once by the next tick. A pause is refused when the recorded cause is external-dependency.',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Episode id (DEC-NNNN).',
          })
          .option('kind', {
            type: 'string',
            demandOption: true,
            describe: `Request: ${PLANNER_REQUESTS.join(', ')}.`,
          })
          .option('text', {
            type: 'string',
            demandOption: true,
            describe: 'What to split, re-prioritise or why to pause.',
          })
          .option('pull', { type: 'number', array: true, describe: 'PRs the request concerns.' })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { persistDecisionLog } = await import('../decisions/remote-persist.js');

        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        if (!/^DEC-\d{4,}$/.test(id)) fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        if (!isDecisionCatalogEnabled()) fail(decisionCatalogDisabledMessage());
        const r = recordPlannerRequest({
          workDir,
          episodeId: id,
          kind: String(argv.kind),
          text: String(argv.text ?? ''),
          prs: ((argv.pull as number[] | undefined) ?? []).filter((n) => Number.isInteger(n)),
        });
        if (!r.ok) fail(r.reason);
        persistDecisionLog({ workDir });
        if (String(argv.format) === 'json')
          emit({ ok: true, decisionId: id, kind: r.event.action });
        else emitText(`episode ${id}: ${r.event.action} requested of the planner`);
      },
    )
    .command(
      'auto-expire',
      'AISDLC-463 — scan pending decisions; for each whose timebox has expired AND that declared an --autonomous-fallback option, pick the fallback and write an `auto-expired` audit event (resolver = "auto-expired"). Decisions without a fallback are left pending (skipped). Idempotent. Use --dry-run to preview.',
      (y) =>
        y
          .option('dry-run', {
            type: 'boolean',
            default: false,
            describe: 'Report what WOULD be auto-expired without writing any events. No mutation.',
          })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { recordEvents } = await import('./decisions-record.js');

        const workDir = writeRoot(Boolean(argv.file));
        const dryRun = Boolean(argv['dry-run']);
        if (!isDecisionCatalogEnabled()) {
          fail(
            decisionCatalogDisabledMessage() +
              '\n[cli-decisions] auto-expire: refusing to mutate the event log while the flag is off.',
          );
        }
        const { decisions } = listDecisions({ workDir });
        const now = new Date();

        const expired: Array<{ decisionId: string; chosenOptionId: string; rationale: string }> =
          [];
        const skipped: Array<{ decisionId: string; reason: string }> = [];

        for (const d of decisions) {
          const lc = d.status.lifecycle;
          // Idempotent: a resolved / terminal-state decision is never re-expired.
          if (isClosedLifecycle(lc)) {
            continue;
          }
          if (!isDecisionTimeboxExpired(d, now)) {
            continue; // not yet expired — leave pending silently
          }
          const fallback = d.spec.autonomousFallbackOptionId;
          if (fallback === undefined) {
            // Expired but no fallback declared — leave pending, log the skip (AC#4).
            skipped.push({ decisionId: d.metadata.id, reason: 'no-autonomous-fallback' });
            continue;
          }
          // Defensive: a fallback referencing a now-missing option shouldn't
          // happen (add validates it) but a hand-edited log could; skip rather
          // than write an invalid answer.
          if (!d.spec.options.some((o) => o.id === fallback)) {
            skipped.push({ decisionId: d.metadata.id, reason: 'fallback-option-missing' });
            continue;
          }
          // AISDLC-703 (DEC-0053): a lapsed timebox never applies a weakening option; the control stays.
          if (fallbackWeakensControl(d.spec.governanceChange, fallback)) {
            skipped.push({ decisionId: d.metadata.id, reason: 'weakening-fallback-control-stays' });
            continue;
          }
          const expiresAt = d.status.timeboxExpiresAt ?? now.toISOString();
          const rationale = `fallback after ${d.spec.timebox ?? 'expired'} timebox`;
          expired.push({ decisionId: d.metadata.id, chosenOptionId: fallback, rationale });

          if (!dryRun) {
            const evt = makeAutoExpiredEvent({
              decisionId: d.metadata.id,
              chosenOptionId: fallback,
              rationale,
              expiredAt: expiresAt,
              ...(d.spec.contextRef !== undefined ? { contextRef: d.spec.contextRef } : {}),
              now,
            });
            recordEvents(argv, workDir, evt.decisionId, [evt]);
          }
        }

        if (String(argv.format) === 'json') {
          emit({ ok: true, dryRun, expired, skipped });
        } else {
          if (dryRun) emitText('(dry-run — no events written)');
          if (expired.length === 0) {
            emitText('no decisions auto-expired.');
          } else {
            emitText(
              `${dryRun ? 'would auto-expire' : 'auto-expired'} ${expired.length} decision(s):`,
            );
            for (const e of expired) {
              emitText(`  ${e.decisionId} → ${e.chosenOptionId} (${e.rationale})`);
            }
          }
          for (const s of skipped) {
            emitText(`  skip ${s.decisionId}: ${s.reason}`);
          }
        }
      },
    )
    .command(
      'override <id> <optionId>',
      'Override a framework-auto-applied decision (RFC-0035 OQ-3 24h window). Records a negative exemplar on the substrate corpus + emits an `overridden` event on the decision log.',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id (DEC-NNNN).',
          })
          .positional('optionId', {
            type: 'string',
            demandOption: true,
            describe: 'The option id the operator picks instead of the framework choice.',
          })
          .option('rationale', { type: 'string', describe: 'Optional reason for the override.' })
          .option('by', { type: 'string', describe: 'Operator identifier (email / login).' })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { makeOverriddenEvent } = await import('../decisions/stage-c.js');
        const { mirrorSubstrateEntry } = await import('../decisions/pending-exemplars.js');
        const { recordOperatorOverride } = await import('../classifier/substrate/override.js');
        const { recordEvents } = await import('./decisions-record.js');

        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        const optionId = String(argv.optionId);
        if (!/^DEC-\d{4,}$/.test(id)) {
          fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        }
        if (!isDecisionCatalogEnabled()) {
          fail(
            decisionCatalogDisabledMessage() +
              '\n[cli-decisions] override: refusing to mutate the event log while the flag is off.',
          );
        }
        const decision = projectDecision(id, { workDir });
        if (decision === null) fail(`decision not found: ${id}`);
        if (decision!.status.lifecycle === 'withdrawn') {
          fail(`${id} is already withdrawn — refusing to override.`);
        }
        if (!decision!.spec.options.some((o) => o.id === optionId)) {
          fail(
            `optionId "${optionId}" is not declared on ${id} — valid options: ${decision!.spec.options.map((o) => o.id).join(', ')}`,
          );
        }

        // Find the most recent stage-c-completed event with autoApplied:true.
        const lastStageC = [...decision!.decisionLog]
          .reverse()
          .find(
            (e) =>
              e.type === 'stage-c-completed' &&
              (e as { autoApplied?: boolean }).autoApplied === true,
          ) as
          | (import('../decisions/index.js').StageCCompletedEvent & {
              autoApplied: boolean;
            })
          | undefined;
        if (!lastStageC) {
          fail(
            `${id} has no auto-applied stage-c-completed event to override — use 'answer' to set an initial answer instead.`,
          );
        }
        const supersededOptionId = lastStageC!.stageC.recommendation.optionId;
        if (supersededOptionId === optionId) {
          fail(`${id} is already auto-applied to ${optionId}; the override would be a no-op.`);
        }

        // Emit the overridden event on the decision log.
        const evt = makeOverriddenEvent({
          decisionId: id,
          chosenOptionId: optionId,
          supersededOptionId,
          ...(typeof argv.rationale === 'string' ? { rationale: String(argv.rationale) } : {}),
          ...(typeof argv.by === 'string' ? { by: String(argv.by) } : {}),
        });
        recordEvents(argv, workDir, evt.decisionId, [evt]);

        // Flip the substrate corpus polarity to negative (AC#6).
        const corpusEntryId = lastStageC!.stageC.corpusEntryId ?? null;
        const corpusFlip = recordOperatorOverride({
          repoRoot: workDir,
          taskType: 'decision-recommendation',
          corpusEntryId,
          newClassification: optionId,
          ...(typeof argv.rationale === 'string' ? { reason: String(argv.rationale) } : {}),
        });

        // Phase 9 mirror — when the substrate flip succeeded, also mirror the
        // corpus entry into pending-exemplars.yaml as a negative candidate
        // for operator review (AC#1). Skip when the substrate flip was a
        // no-op (no corpus entry, window expired) — there's nothing to
        // mirror in that case.
        let pendingMirror: { appended: boolean; entryId?: string } = { appended: false };
        if (corpusFlip.flipped && corpusFlip.entry) {
          const result = mirrorSubstrateEntry({
            repoRoot: workDir,
            entry: corpusFlip.entry,
            decisionId: id,
          });
          if (result) {
            pendingMirror = { appended: result.appended, entryId: result.entry.id };
          }
        }

        if (String(argv.format) === 'json') {
          emit({
            ok: true,
            decisionId: id,
            chosenOptionId: optionId,
            supersededOptionId,
            corpusFlip,
            pendingMirror,
          });
        } else {
          emitText(`decision overridden: ${id} — ${supersededOptionId} → ${optionId}`);
          if (corpusFlip.flipped) {
            emitText(`  substrate corpus: negative exemplar recorded`);
          } else {
            emitText(`  substrate corpus: no flip (${corpusFlip.reason ?? 'unknown'})`);
          }
          if (pendingMirror.appended) {
            emitText(
              `  pending-exemplars: mirrored as negative candidate (id=${pendingMirror.entryId})`,
            );
          } else if (corpusFlip.flipped) {
            emitText(`  pending-exemplars: already mirrored (no-op)`);
          }
        }
      },
    )
    .command(
      'extend <id>',
      'AISDLC-447 — extend (or set) a decision timebox. Emits a `timebox-extended` event with the previous + new expiry timestamps for audit. Accepts ISO-8601 durations or categorical aliases (URGENT/24H/WEEK/BACKLOG).',
      (y) =>
        y
          .positional('id', {
            type: 'string',
            demandOption: true,
            describe: 'Decision id (DEC-NNNN).',
          })
          .option('timebox', {
            type: 'string',
            demandOption: true,
            describe: `New timebox. ISO-8601 duration (PT4H, P1D, ...) or alias (${Object.keys(TIMEBOX_CATEGORICAL_ALIASES).join('|')}). Expiry is computed as now+duration.`,
          })
          .option('rationale', {
            type: 'string',
            describe: 'Optional rationale for the extension.',
          })
          .option('by', { type: 'string', describe: 'Operator identifier (email / login).' })
          .option('format', {
            type: 'string',
            choices: ['json', 'text'] as const,
            default: 'text' as const,
          }),
      async (argv) => {
        const { recordEvents } = await import('./decisions-record.js');

        const workDir = writeRoot(Boolean(argv.file));
        const id = String(argv.id);
        if (!/^DEC-\d{4,}$/.test(id)) {
          fail(`invalid decision id: ${id} — expected DEC-NNNN`);
        }
        if (!isDecisionCatalogEnabled()) {
          fail(
            decisionCatalogDisabledMessage() +
              '\n[cli-decisions] extend: refusing to mutate the event log while the flag is off.',
          );
        }
        const decision = projectDecision(id, { workDir });
        if (decision === null) fail(`decision not found: ${id}`);
        if (decision!.status.lifecycle === 'withdrawn') {
          fail(`${id} is already withdrawn — refusing to extend.`);
        }

        let parsed: ReturnType<typeof parseTimebox>;
        try {
          parsed = parseTimebox(String(argv.timebox));
        } catch (err) {
          fail((err as Error).message);
        }

        const eventNow = new Date();
        const newExpiresAt = computeTimeboxExpiresAt(parsed.durationMs, eventNow);
        const previousExpiresAt = decision!.status.timeboxExpiresAt ?? null;

        const evt = makeTimeboxExtendedEvent({
          decisionId: id,
          newTimebox: parsed.duration,
          newTimeboxExpiresAt: newExpiresAt,
          previousTimeboxExpiresAt: previousExpiresAt,
          ...(typeof argv.rationale === 'string' ? { rationale: String(argv.rationale) } : {}),
          ...(typeof argv.by === 'string' ? { by: String(argv.by) } : {}),
          now: eventNow,
        });
        recordEvents(argv, workDir, evt.decisionId, [evt]);

        if (String(argv.format) === 'json') {
          emit({
            ok: true,
            decisionId: id,
            newTimebox: parsed.duration,
            newTimeboxExpiresAt: newExpiresAt,
            previousTimeboxExpiresAt: previousExpiresAt,
          });
        } else {
          emitText(`decision timebox extended: ${id}`);
          emitText(`  previous expiry: ${previousExpiresAt ?? '(none)'}`);
          emitText(`  new timebox:     ${parsed.duration}`);
          emitText(`  new expiry:      ${newExpiresAt}`);
        }
      },
    )
    .command(
      'fatigue',
      'RFC-0035 §7.2 — operator fatigue signal: set, clear, status. Under fatigue, m/l/xl decisions defer to tomorrow; only small + reversible + LLM-eligible auto-decide.',
      (sub) =>
        sub
          .command(
            'set',
            'Declare explicit operator fatigue. Defers m/l/xl decisions; only small reversible decisions are surfaced.',
            (y) =>
              y
                .option('reason', {
                  type: 'string',
                  describe:
                    'Optional short note (e.g. "long walkthrough day"). Persisted to .ai-sdlc/operator-state.yaml for audit.',
                })
                .option('format', {
                  type: 'string',
                  choices: ['json', 'text'] as const,
                  default: 'text' as const,
                }),
            async (argv) => {
              const { setFatigue } = await import('../decisions/fatigue.js');

              const workDir = String(argv['work-dir']);
              // Phase 7 read-write: `fatigue` is a session-state command, NOT a
              // decision-mutating one. It works regardless of the catalog flag
              // because the orchestrator's tier-aware dispatch policy uses the
              // operator-state file independently of the catalog itself.
              const { path, state } = setFatigue(workDir, {
                ...(typeof argv.reason === 'string' && argv.reason
                  ? { reason: String(argv.reason) }
                  : {}),
              });
              if (String(argv.format) === 'json') {
                emit({ ok: true, path, state });
              } else {
                emitText(`fatigue set: active (declaredAt=${state.fatigueDeclaredAt})`);
                if (state.fatigueReason) emitText(`  reason: ${state.fatigueReason}`);
                emitText(`  state file: ${path}`);
                emitText(
                  '  policy: m/l/xl decisions deferred; only small + reversible + LLM-eligible auto-decide.',
                );
              }
            },
          )
          .command(
            'clear',
            'Clear explicit operator fatigue. Resumes normal dispatch policy. Audit fields (declaredAt, reason) are preserved.',
            (y) =>
              y.option('format', {
                type: 'string',
                choices: ['json', 'text'] as const,
                default: 'text' as const,
              }),
            async (argv) => {
              const { clearFatigue } = await import('../decisions/fatigue.js');

              const workDir = String(argv['work-dir']);
              const { path, state } = clearFatigue(workDir);
              if (String(argv.format) === 'json') {
                emit({ ok: true, path, state });
              } else {
                emitText('fatigue cleared.');
                emitText(`  state file: ${path}`);
              }
            },
          )
          .command(
            'status',
            'Show current fatigue status (explicit + inferred when opted-in).',
            (y) =>
              y.option('format', {
                type: 'string',
                choices: ['json', 'text'] as const,
                default: 'text' as const,
              }),
            async (argv) => {
              const { getFatigueStatus, resolveOperatorStatePath } =
                await import('../decisions/fatigue.js');
              const { loadDecisionsConfig, resolveDecisionsConfig } =
                await import('../decisions/decisions-config.js');

              const workDir = String(argv['work-dir']);
              // Compose with the project's decisions-config.yaml so the
              // inferFromBehavior flag controls whether the status reflects
              // any inferred signal at all. We do NOT compute inferred signal
              // here — that requires hot-path analytics; `status` just reports
              // the explicit state + config gates.
              const cfg = resolveDecisionsConfig(loadDecisionsConfig({ workDir }));
              const status = getFatigueStatus(workDir, { config: cfg.fatigue });
              if (String(argv.format) === 'json') {
                emit({
                  ok: true,
                  active: status.active,
                  explicit: status.explicit,
                  inferred: status.inferred,
                  declaredAt: status.declaredAt,
                  reason: status.reason,
                  config: status.config,
                  statePath: resolveOperatorStatePath(workDir),
                });
              } else {
                emitText(`fatigue active:    ${status.active}`);
                emitText(`  explicit:        ${status.explicit}`);
                emitText(`  inferred:        ${status.inferred}`);
                emitText(
                  `  inferFromBehavior: ${status.config.inferFromBehavior} (opt-in; default off per OQ-8)`,
                );
                if (status.declaredAt) emitText(`  declaredAt:      ${status.declaredAt}`);
                if (status.reason) emitText(`  reason:          ${status.reason}`);
                emitText(`  state file:      ${resolveOperatorStatePath(workDir)}`);
              }
            },
          )
          .demandCommand(1, 'A fatigue subcommand is required (set | clear | status).')
          .strict(),
    )
    .command(
      'corpus',
      'Substrate calibration corpus commands (composes with RFC-0024 shared substrate).',
      (sub) =>
        sub
          .command(
            'aggregate',
            'Aggregate the substrate corpus across all 5 task types (per-task metrics + cross-task rollup + anchor candidates per OQ-11).',
            (y) =>
              y
                .option('format', {
                  type: 'string',
                  choices: ['json', 'text'] as const,
                  default: 'text' as const,
                })
                .option('anchor-threshold', {
                  type: 'number',
                  describe:
                    'Override the anchor-promotion threshold (default 3 per OQ-11). Negative-polarity clusters at or above this size surface as anchor candidates.',
                }),
            async (argv) => {
              const { aggregateDecisionCorpus } = await import('../decisions/corpus-aggregator.js');

              const workDir = String(argv['work-dir']);
              const opts: Parameters<typeof aggregateDecisionCorpus>[0] = { workDir };
              if (typeof argv['anchor-threshold'] === 'number') {
                opts.anchorPromotionThreshold = Number(argv['anchor-threshold']);
              }
              const result: AggregateCorpusResult = aggregateDecisionCorpus(opts);
              if (String(argv.format) === 'json') {
                emit({ ok: true, ...result });
              } else {
                emitText('Substrate calibration corpus aggregate');
                emitText('  per-task-type:');
                for (const m of result.perTaskType) {
                  emitText(
                    `    ${m.taskType.padEnd(28)} total=${m.total}  pos=${m.positive}  neg=${m.negative}  pending=${m.pending}` +
                      `  accuracy=${m.accuracy === null ? 'n/a' : m.accuracy.toFixed(3)}` +
                      `  coverage=${m.coverage === null ? 'n/a' : m.coverage.toFixed(3)}` +
                      `  avgConf=${m.avgConfidence === null ? 'n/a' : m.avgConfidence.toFixed(3)}`,
                  );
                }
                emitText('  aggregate:');
                const a = result.aggregate;
                emitText(
                  `    total=${a.total}  pos=${a.positive}  neg=${a.negative}  pending=${a.pending}` +
                    `  accuracy=${a.accuracy === null ? 'n/a' : a.accuracy.toFixed(3)}` +
                    `  coverage=${a.coverage === null ? 'n/a' : a.coverage.toFixed(3)}`,
                );
                emitText(
                  `  anchor candidates (≥${result.anchorPromotionThreshold} consistent overrides):`,
                );
                if (result.anchorCandidates.length === 0) {
                  emitText('    (none)');
                } else {
                  for (const ac of result.anchorCandidates) {
                    emitText(
                      `    ${ac.taskType.padEnd(28)} → ${ac.operatorOverrideClassification}` +
                        `  count=${ac.count}  avgConfWhenWrong=${ac.avgConfidenceWhenWrong.toFixed(3)}`,
                    );
                  }
                }
              }
            },
          )
          .demandCommand(1, 'A corpus subcommand is required (e.g. aggregate).')
          .strict(),
    )
    .command(
      'exemplars',
      'RFC-0035 Phase 9 — override-driven calibration loop (pending-exemplars.yaml).',
      (sub) =>
        sub
          .command(
            'list',
            'List pending exemplars from .ai-sdlc/pending-exemplars.yaml.',
            (y) =>
              y
                .option('format', {
                  type: 'string',
                  choices: ['json', 'table'] as const,
                  default: 'table' as const,
                })
                .option('disposition', {
                  type: 'string',
                  choices: ['pending', 'affirmed', 'reclassified', 'rejected', 'all'] as const,
                  default: 'pending' as const,
                  describe: 'Filter by disposition. Default: pending (review queue).',
                }),
            async (argv) => {
              const { readPendingExemplars } = await import('../decisions/pending-exemplars.js');

              const workDir = String(argv['work-dir']);
              const all = readPendingExemplars(workDir);
              const filtered =
                argv.disposition === 'all'
                  ? all
                  : all.filter((e) => e.disposition === argv.disposition);
              if (String(argv.format) === 'json') {
                emit({ ok: true, exemplars: filtered });
              } else {
                if (filtered.length === 0) {
                  emitText(`(no exemplars with disposition=${argv.disposition})`);
                } else {
                  process.stdout.write(renderPendingExemplarsTable(filtered));
                }
              }
            },
          )
          .command(
            'affirm <exemplarId>',
            'Affirm a pending exemplar (LLM was right) — promotes to decision-exemplars.yaml.',
            (y) =>
              y
                .positional('exemplarId', { type: 'string', demandOption: true })
                .option('rationale', { type: 'string' })
                .option('by', { type: 'string' })
                .option('defer-promote', {
                  type: 'boolean',
                  default: false,
                  describe: 'Set disposition only; defer promotion to a later `promote-all` batch.',
                }),
            async (argv) => {
              const { disposeAndOptionallyPromote } =
                await import('../decisions/decision-exemplars.js');

              const workDir = String(argv['work-dir']);
              const result = disposeAndOptionallyPromote({
                repoRoot: workDir,
                exemplarId: String(argv.exemplarId),
                disposition: 'affirmed',
                ...(typeof argv.rationale === 'string'
                  ? { rationale: String(argv.rationale) }
                  : {}),
                ...(typeof argv.by === 'string' ? { by: String(argv.by) } : {}),
                autoPromote: !argv['defer-promote'],
              });
              if (!result.disposition.updated) {
                if (result.disposition.reason === 'not-found') {
                  fail(`pending exemplar not found: ${argv.exemplarId}`);
                }
                emitText(
                  `no-op: ${argv.exemplarId} (${result.disposition.reason ?? 'already-disposed'})`,
                );
                return;
              }
              const promoted = result.promotion?.promoted ?? false;
              emit({ ok: true, disposition: 'affirmed', promoted, exemplarId: argv.exemplarId });
            },
          )
          .command(
            'reclassify <exemplarId>',
            'Reclassify a pending exemplar (operator picks a different classification).',
            (y) =>
              y
                .positional('exemplarId', { type: 'string', demandOption: true })
                .option('classification', {
                  type: 'string',
                  demandOption: true,
                  describe: 'The classification the operator picks instead.',
                })
                .option('rationale', { type: 'string' })
                .option('by', { type: 'string' })
                .option('defer-promote', { type: 'boolean', default: false }),
            async (argv) => {
              const { disposeAndOptionallyPromote } =
                await import('../decisions/decision-exemplars.js');

              const workDir = String(argv['work-dir']);
              const result = disposeAndOptionallyPromote({
                repoRoot: workDir,
                exemplarId: String(argv.exemplarId),
                disposition: 'reclassified',
                classification: String(argv.classification),
                ...(typeof argv.rationale === 'string'
                  ? { rationale: String(argv.rationale) }
                  : {}),
                ...(typeof argv.by === 'string' ? { by: String(argv.by) } : {}),
                autoPromote: !argv['defer-promote'],
              });
              if (!result.disposition.updated) {
                if (result.disposition.reason === 'not-found') {
                  fail(`pending exemplar not found: ${argv.exemplarId}`);
                }
                emitText(
                  `no-op: ${argv.exemplarId} (${result.disposition.reason ?? 'already-disposed'})`,
                );
                return;
              }
              emit({
                ok: true,
                disposition: 'reclassified',
                promoted: result.promotion?.promoted ?? false,
                exemplarId: argv.exemplarId,
              });
            },
          )
          .command(
            'reject <exemplarId>',
            'Reject a pending exemplar (not a useful calibration signal).',
            (y) =>
              y
                .positional('exemplarId', { type: 'string', demandOption: true })
                .option('rationale', { type: 'string' })
                .option('by', { type: 'string' }),
            async (argv) => {
              const { rejectPendingExemplar } = await import('../decisions/pending-exemplars.js');

              const workDir = String(argv['work-dir']);
              const result = rejectPendingExemplar({
                repoRoot: workDir,
                exemplarId: String(argv.exemplarId),
                ...(typeof argv.rationale === 'string'
                  ? { rationale: String(argv.rationale) }
                  : {}),
                ...(typeof argv.by === 'string' ? { by: String(argv.by) } : {}),
              });
              if (!result.updated) {
                if (result.reason === 'not-found') {
                  fail(`pending exemplar not found: ${argv.exemplarId}`);
                }
                emitText(`no-op: ${argv.exemplarId} (${result.reason ?? 'already-disposed'})`);
                return;
              }
              emit({ ok: true, disposition: 'rejected', exemplarId: argv.exemplarId });
            },
          )
          .command(
            'promote-all',
            'Promote every disposed (affirmed / reclassified) pending exemplar to decision-exemplars.yaml.',
            (y) =>
              y.option('by', { type: 'string' }).option('format', {
                type: 'string',
                choices: ['json', 'text'] as const,
                default: 'text' as const,
              }),
            async (argv) => {
              const { promoteAllDisposedPendingExemplars } =
                await import('../decisions/decision-exemplars.js');

              const workDir = String(argv['work-dir']);
              const result = promoteAllDisposedPendingExemplars({
                repoRoot: workDir,
                ...(typeof argv.by === 'string' ? { promotedBy: String(argv.by) } : {}),
              });
              if (String(argv.format) === 'json') {
                emit({ ok: true, ...result });
              } else {
                emitText(
                  `promoted ${result.promotedCount} pending exemplars (${result.skippedCount} already promoted).`,
                );
                for (const [taskType, count] of Object.entries(result.perTaskType)) {
                  emitText(`  ${taskType}: ${count}`);
                }
              }
            },
          )
          .command(
            'sweep',
            'Mirror substrate corpus polarity-resolved entries into pending-exemplars.yaml.',
            (y) =>
              y
                .option('include-positives', {
                  type: 'boolean',
                  default: false,
                  describe:
                    'Also mirror positive (silence-promoted) entries. Default: negatives only.',
                })
                .option('format', {
                  type: 'string',
                  choices: ['json', 'text'] as const,
                  default: 'text' as const,
                }),
            async (argv) => {
              const { runCalibrationSweep } = await import('../decisions/calibration-sweep.js');

              const workDir = String(argv['work-dir']);
              const result = runCalibrationSweep({
                repoRoot: workDir,
                mode: argv['include-positives'] ? 'include-positives' : 'negatives-only',
              });
              if (String(argv.format) === 'json') {
                emit({ ok: true, ...result });
              } else {
                emitText(
                  `mirrored ${result.mirroredCount} substrate entries into pending-exemplars.yaml (mode=${result.mode}).`,
                );
                emitText(`  skipped existing: ${result.skippedExisting}`);
                for (const [taskType, count] of Object.entries(result.perTaskType)) {
                  emitText(`  ${taskType}: ${count}`);
                }
              }
            },
          )
          .command(
            'digest',
            'Render the weekly pending-exemplars digest (AC#3).',
            (y) =>
              y
                .option('window-days', { type: 'number', default: 7 })
                .option('format', {
                  type: 'string',
                  choices: ['markdown', 'json'] as const,
                  default: 'markdown' as const,
                })
                .option('oldest-limit', { type: 'number', default: 10 }),
            async (argv) => {
              const { buildPendingExemplarsDigest, renderPendingExemplarsDigestMarkdown } =
                await import('../decisions/exemplars-digest.js');

              const workDir = String(argv['work-dir']);
              const digest = buildPendingExemplarsDigest({
                repoRoot: workDir,
                windowDays: Number(argv['window-days']),
                oldestLimit: Number(argv['oldest-limit']),
              });
              if (String(argv.format) === 'json') {
                emit({ ok: true, digest });
              } else {
                process.stdout.write(renderPendingExemplarsDigestMarkdown(digest));
              }
            },
          )
          .command(
            'paths',
            'Print resolved pending-exemplars / decision-exemplars paths and substrate corpus dirs.',
            (y) =>
              y.option('format', {
                type: 'string',
                choices: ['json'] as const,
                default: 'json' as const,
              }),
            async (argv) => {
              const { readDecisionExemplars, resolveDecisionExemplarsPath } =
                await import('../decisions/decision-exemplars.js');
              const { readPendingExemplars, resolvePendingExemplarsPath } =
                await import('../decisions/pending-exemplars.js');
              const { readCorpus } = await import('../classifier/substrate/corpus.js');

              const workDir = String(argv['work-dir']);
              emit({
                ok: true,
                pendingExemplarsPath: resolvePendingExemplarsPath(workDir),
                decisionExemplarsPath: resolveDecisionExemplarsPath(workDir),
                pendingCount: readPendingExemplars(workDir).length,
                decisionExemplarsCount: readDecisionExemplars(workDir).length,
                // Touch readCorpus and promotePendingExemplar to keep tree-shake-safe
                // re-exports stable (callers may inspect substrate corpus sizes separately).
                substrateNegativeCount: ((): number => {
                  let n = 0;
                  for (const tt of [
                    'capture-triage',
                    'capture-severity',
                    'pr-comment-is-capture',
                    'dor-answer-is-new-concern',
                    'decision-recommendation',
                  ] as const) {
                    for (const e of readCorpus(workDir, tt)) {
                      if (e.polarity === 'negative') n++;
                    }
                  }
                  return n;
                })(),
              });
            },
          )
          .demandCommand(1, 'An exemplars subcommand is required.')
          .strict(),
    )
    .command(
      'evidence',
      'AISDLC-1451 (DEC-0442) — the evidence ledger a research subagent writes before a decision question is asked: check it, generate facts from their sources, hash the draft it covers, or attach it to an open decision.',
      (sub) =>
        sub
          .command(
            'check <ledger>',
            'Validate an evidence ledger and re-verify its file quotes, record and task ids and paths. Exits non-zero on any failure, listing each failing entry.',
            (y) =>
              y
                .positional('ledger', { type: 'string', demandOption: true })
                .option('draft', {
                  type: 'string',
                  describe:
                    'The draft question the ledger covers; its hash must equal draftSha256.',
                })
                .option('format', {
                  type: 'string',
                  choices: ['json', 'text'] as const,
                  default: 'text' as const,
                }),
            (argv) => {
              const workDir = String(argv['work-dir']);
              const ledgerPath = String(argv.ledger);
              let ledger: unknown;
              try {
                ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
              } catch (e) {
                return fail(`cannot read ledger ${ledgerPath}: ${(e as Error).message}`);
              }
              let draftText: string | undefined;
              if (typeof argv.draft === 'string') {
                try {
                  draftText = readFileSync(argv.draft, 'utf8');
                } catch (e) {
                  return fail(`cannot read draft ${argv.draft}: ${(e as Error).message}`);
                }
              }
              const recordId = recordIdFromLedgerPath(ledgerPath);
              const result = checkEvidenceLedger(ledger, {
                ...(recordId ? { recordId } : {}),
                repoRoot: workDir,
                ...(draftText !== undefined ? { draftText } : {}),
              });
              if (String(argv.format) === 'json') emit({ ledger: ledgerPath, ...result });
              else if (result.ok) emitText(`evidence ledger passes: ${ledgerPath}`);
              if (!result.ok) {
                process.stderr.write(
                  `[cli-decisions] ${formatEvidenceRefusal(ledgerPath, result.failures)}\n`,
                );
                process.exit(1);
              }
            },
          )
          .command(
            'facts <items..>',
            'AISDLC-1752 — read each item at its source and write facts.md (one sentence each, to paste into the draft) and ledger.json (their checked entries). Items: pr:<n>, task:<id>, dec:<id>, file:<path>#<text>, board:<id>, run:<id>. Any unreadable item fails the command and nothing is written.',
            (y) =>
              y
                .positional('items', {
                  type: 'string',
                  array: true,
                  demandOption: true,
                  describe: 'pr:<n> task:<id> dec:<id> file:<path>#<text> board:<id> run:<id>',
                })
                .option('out', {
                  type: 'string',
                  demandOption: true,
                  describe: 'Directory for facts.md and ledger.json.',
                }),
            async (argv) => {
              const { collectFacts, formatFactsBlock } =
                await import('../decisions/evidence-facts.js');
              const { now } = await import('../clock.js');
              const { entries, failures } = collectFacts((argv.items as string[]).map(String), {
                repoRoot: String(argv['work-dir']),
                runner: cliDeps.runner ?? createSystemRunner(),
                now,
              });
              if (failures.length > 0) {
                return fail(
                  `evidence facts: nothing written\n${failures.map((f) => `  ${f.item}: ${f.reason}`).join('\n')}`,
                );
              }
              const dir = String(argv.out);
              const block = formatFactsBlock(entries);
              mkdirSync(dir, { recursive: true });
              writeFileSync(joinPath(dir, 'facts.md'), block);
              writeFileSync(
                joinPath(dir, 'ledger.json'),
                `${JSON.stringify({ schemaVersion: 1, entries }, null, 2)}\n`,
              );
              emitText(block);
            },
          )
          .command(
            'hash <draft>',
            'Print the draftSha256 of a draft question (the same normalization the AskUserQuestion gate uses; Evidence lines are left out).',
            (y) => y.positional('draft', { type: 'string', demandOption: true }),
            (argv) => {
              const path = String(argv.draft);
              let text: string;
              try {
                text = readFileSync(path, 'utf8');
              } catch (e) {
                return fail(`cannot read draft ${path}: ${(e as Error).message}`);
              }
              emitText(draftSha256(text));
            },
          )
          .command(
            'attach <id> <ledger>',
            'AISDLC-1661 — attach a passing evidence ledger (and optionally its recommendation) to an open decision. Records no answer. With --file --pr the ledger is filed on its own branch and PR.',
            (y) =>
              y
                .positional('id', { type: 'string', demandOption: true })
                .positional('ledger', { type: 'string', demandOption: true })
                .option('draft', {
                  type: 'string',
                  describe:
                    'The draft question the ledger covers; its hash must equal draftSha256. Stored in the ledger and shown on the Decisions screen.',
                })
                .option('structure', { type: 'string', describe: STRUCTURE_DESCRIBE })
                .option('option', {
                  type: 'array',
                  string: true,
                  describe:
                    "Repeat for each researched option: 'id:description'. Replaces the options of the decision (needs --recommend and --reason). Required for a record with no real options.",
                })
                .option('recommend', {
                  type: 'string',
                  describe: 'Option id the research recommends (needs --reason).',
                })
                .option('reason', {
                  type: 'string',
                  describe: 'Why the --recommend option is recommended.',
                })
                .option('counter-argument', {
                  type: 'string',
                  describe: 'The case against the --recommend option. Required with --recommend.',
                }),
            async (argv) => {
              const id = String(argv.id);
              if (!/^DEC-\d{4,}$/.test(id)) fail(`invalid decision id: ${id} — expected DEC-NNNN`);
              if (!isDecisionCatalogEnabled()) fail(decisionCatalogDisabledMessage());
              if (argv.file && !argv.pr) {
                fail('evidence attach --file needs --pr: a filing branch without a PR never lands');
              }
              const recommend = argv.recommend;
              const reason = typeof argv.reason === 'string' ? argv.reason.trim() : '';
              if (recommend !== undefined && reason === '') fail('--recommend needs --reason');
              if (recommend === undefined && argv.reason !== undefined) {
                fail('--reason needs --recommend');
              }
              const counterArgument = optionalText(argv.counterArgument);
              if (recommend !== undefined && !counterArgument) {
                fail('--recommend needs --counter-argument: say what speaks against that option');
              }
              if (recommend === undefined && argv.counterArgument !== undefined) {
                fail('--counter-argument needs --recommend');
              }
              let replacement: DecisionOption[] | undefined;
              const specs = (argv.option as string[] | undefined) ?? [];
              if (specs.length > 0) {
                try {
                  replacement = parseOptionSpecs(specs);
                } catch (e) {
                  return fail((e as Error).message);
                }
                if (new Set(replacement.map((o) => o.id)).size !== replacement.length) {
                  fail('--option ids must be unique');
                }
                if (recommend === undefined) fail('--option needs --recommend and --reason');
              }
              const repoRoot = String(argv['work-dir']);
              const workDir = writeRoot(Boolean(argv.file));
              const decision = projectDecision(id, { workDir: repoRoot });
              // Under --file the decision may exist only on origin; fileDecision checks it there.
              if (decision === null && !argv.file) fail(`decision not found: ${id}`);
              if (decision !== null && decision.status.lifecycle !== 'open') {
                fail(`${id} is ${decision.status.lifecycle}, not open; nothing attached`);
              }
              if (decision !== null && awaitsRealOptions(decision) && replacement === undefined) {
                fail(
                  `${id} has no real options yet; attach with --option id:description (repeated), --recommend, --reason and --counter-argument`,
                );
              }
              // A timebox fallback or weakening tag names option ids; new options would change
              // what they mean, so such a record keeps its own.
              if (
                replacement !== undefined &&
                (decision?.spec.autonomousFallbackOptionId !== undefined ||
                  decision?.spec.governanceChange !== undefined)
              ) {
                fail(
                  `${id} has an autonomous fallback or a governance-change tag; its options cannot be replaced`,
                );
              }
              const valid = replacement ?? decision?.spec.options;
              if (
                recommend !== undefined &&
                valid !== undefined &&
                !valid.some((o) => o.id === recommend)
              ) {
                fail(
                  `--recommend "${recommend}" is not declared on ${id} — valid options: ${valid.map((o) => o.id).join(', ')}`,
                );
              }
              let draftText: string | undefined;
              if (typeof argv.draft === 'string') {
                try {
                  draftText = readFileSync(argv.draft, 'utf8');
                } catch (e) {
                  return fail(`cannot read draft ${argv.draft}: ${(e as Error).message}`);
                }
              }
              const what = `evidence attach ${id}`;
              let structure: unknown;
              if (typeof argv.structure === 'string') {
                try {
                  structure = readStructure(
                    what,
                    argv.structure,
                    typeof argv.draft === 'string' ? argv.draft : undefined,
                  );
                } catch (e) {
                  if (!(e instanceof AnswerRefused)) throw e;
                  fail(e.message);
                }
              }
              // With --option the ledger and its --structure describe the replacement options.
              const recordOptions = replacement
                ? { ids: replacement.map((o) => o.id) }
                : decision && recordOptionsOf(decision);
              const scope: RecordScope = {
                recordId: id,
                ...(recordOptions ? { recordOptions } : {}),
              };
              const { findRemoteLedger } = await import('./file.js');
              const { now: clockNow } = await import('../clock.js');
              const { recordEvents } = await import('./decisions-record.js');
              const ledgerPath = String(argv.ledger);
              const checked = loadAndCheckLedger(ledgerPath, {
                ...scope,
                repoRoot,
                ...(draftText !== undefined ? { draftText } : {}),
              });
              if (!checked.ok || checked.text === null) {
                fail(
                  `evidence attach ${id}: refused, no passing evidence ledger. ${formatEvidenceRefusal(ledgerPath, checked.failures)}`,
                );
              }
              let text = checked.text;
              if (draftText !== undefined) {
                try {
                  text = ledgerWithDraft(what, text, draftText, repoRoot, scope, structure);
                } catch (e) {
                  if (!(e instanceof AnswerRefused)) throw e;
                  fail(e.message);
                }
              }
              const rel = decisionLedgerRel(id);
              const replaced =
                [workDir, repoRoot].some((d) => existsSync(joinPath(d, rel))) ||
                (Boolean(argv.file) && findRemoteLedger(repoRoot, id, rel).found !== null);
              const events: DecisionEvent[] =
                recommend === undefined
                  ? []
                  : [
                      {
                        eventVersion: 'v1',
                        type: 'research-recommendation',
                        ts: clockNow().toISOString(),
                        decisionId: id,
                        recommendedOptionId: recommend,
                        reason,
                        counterArgument,
                        ...(replacement !== undefined ? { options: replacement } : {}),
                      },
                    ];
              let filed: { path: string } | undefined;
              if (argv.file) {
                filed = recordEvents(
                  argv,
                  workDir,
                  id,
                  events,
                  true,
                  [{ rel, content: text }],
                  true,
                );
              } else {
                if (events.length > 0) recordEvents(argv, workDir, id, events, true);
                storeLedgerLocally(workDir, id, text, repoRoot);
                // AISDLC-1662: the ledger answers the research request. A ledger written to a task
                // worktree is not yet where the app reads, so the record stays until it arrives.
                if (workDir === repoRoot) {
                  const { clearResearchRecord } = await import('../decisions/research-request.js');
                  clearResearchRecord({ projectRoot: repoRoot }, id);
                }
              }
              emitText(
                `evidence ledger ${replaced ? 'replaced' : 'attached'}: ${id}${filed ? ` (${filed.path})` : ''}`,
              );
              if (recommend !== undefined) {
                const openingStands =
                  replacement === undefined &&
                  decision?.spec.recommendedOptionId !== undefined &&
                  decision.status.recommendationReason === undefined;
                emitText(
                  openingStands
                    ? `  recommendation recorded, but the opening recommendation (${decision.spec.recommendedOptionId}) stands`
                    : `  recommended: ${recommend}`,
                );
                if (replacement !== undefined) {
                  emitText(`  options: ${replacement.map((o) => o.id).join(', ')}`);
                }
              }
            },
          )
          .demandCommand(1, 'An evidence subcommand is required (check | facts | hash | attach).')
          .strict(),
    )
    .command(
      'research-request',
      'AISDLC-1662 — the research request of an open decision: request it, or record that a run is running or failed. Attach the ledger with `evidence attach`.',
      (sub) => {
        const load = () => import('../decisions/research-request.js');
        const report = (verb: string, r: ResearchWrite) => {
          if (!r.ok) fail(`research-request ${verb}: ${r.reason}`);
          else emitText(`research ${r.record.status}: ${r.record.decisionId}`);
        };
        return sub
          .command(
            'request <id>',
            'Ask for research on an open decision; a repeat request replaces the record.',
            (y) =>
              y
                .positional('id', { type: 'string', demandOption: true })
                .option('note', { type: 'string', describe: 'A line for the research run.' })
                .option('by', { type: 'string', default: 'operator' }),
            async (argv) =>
              report(
                'request',
                (await load()).requestResearch({
                  projectRoot: String(argv['work-dir']),
                  decisionId: String(argv.id),
                  by: String(argv.by),
                  ...(typeof argv.note === 'string' ? { note: argv.note } : {}),
                }),
              ),
          )
          .command(
            'running <id>',
            'Record that a research run started for a requested decision.',
            (y) =>
              y.positional('id', { type: 'string', demandOption: true }).option('session', {
                type: 'string',
                demandOption: true,
                describe: 'Who runs the research.',
              }),
            async (argv) =>
              report(
                'running',
                (await load()).markResearchRunning({
                  projectRoot: String(argv['work-dir']),
                  decisionId: String(argv.id),
                  session: String(argv.session),
                }),
              ),
          )
          .command(
            'failed <id>',
            'Record that a research run stopped before attaching a ledger.',
            (y) =>
              y.positional('id', { type: 'string', demandOption: true }).option('reason', {
                type: 'string',
                demandOption: true,
                describe: 'Why the run stopped.',
              }),
            async (argv) =>
              report(
                'failed',
                (await load()).markResearchFailed({
                  projectRoot: String(argv['work-dir']),
                  decisionId: String(argv.id),
                  reason: String(argv.reason),
                }),
              ),
          )
          .demandCommand(
            1,
            'A research-request subcommand is required (request | running | failed).',
          )
          .strict();
      },
    )
    .command(
      'proposal',
      'AISDLC-1663 — a free-text answer the operator wrote in the control app: show it, propose an option for it, or record why none can be proposed. The operator confirms; nothing here answers the decision.',
      (sub) => {
        const load = () => import('../decisions/proposal-request.js');
        const report = (verb: string, r: ProposalWrite) => {
          if (!r.ok) fail(`proposal ${verb}: ${r.reason}`);
          else emitText(`proposal ${r.record.status}: ${r.record.decisionId}`);
        };
        return sub
          .command(
            'show <id>',
            'Print the request of a decision as JSON.',
            (y) => y.positional('id', { type: 'string', demandOption: true }),
            async (argv) => {
              const record = (await load()).readProposalRecord(
                { projectRoot: String(argv['work-dir']) },
                String(argv.id),
              );
              if (!record) fail(`proposal show: ${String(argv.id)} has no proposal request`);
              else emitText(JSON.stringify(record, null, 2));
            },
          )
          .command(
            'propose <id>',
            'Propose an existing option (--option) or a new one (--new-option with --description).',
            (y) =>
              y
                .positional('id', { type: 'string', demandOption: true })
                .option('requested-at', {
                  type: 'string',
                  demandOption: true,
                  describe: 'The requestedAt of the text that was read (see show).',
                })
                .option('option', { type: 'string', describe: 'An option of the decision.' })
                .option('condition', { type: 'string', describe: 'One condition on --option.' })
                .option('new-option', { type: 'string', describe: 'Id of a new option.' })
                .option('description', { type: 'string', describe: 'What the new option is.' })
                .conflicts('option', 'new-option')
                .implies('condition', 'option')
                .implies('new-option', 'description')
                .check(
                  (a) => Boolean(a.option ?? a['new-option']) || 'give --option or --new-option',
                ),
            async (argv) =>
              report(
                'propose',
                (await load()).proposeAnswer({
                  projectRoot: String(argv['work-dir']),
                  decisionId: String(argv.id),
                  requestedAt: String(argv['requested-at']),
                  proposal:
                    typeof argv.option === 'string'
                      ? {
                          kind: 'option',
                          optionId: argv.option,
                          ...(typeof argv.condition === 'string'
                            ? { condition: argv.condition }
                            : {}),
                        }
                      : {
                          kind: 'new',
                          optionId: String(argv['new-option']),
                          description: String(argv.description ?? ''),
                        },
                }),
              ),
          )
          .command(
            'failed <id>',
            'Record why no answer can be proposed.',
            (y) =>
              y
                .positional('id', { type: 'string', demandOption: true })
                .option('requested-at', { type: 'string', demandOption: true })
                .option('reason', { type: 'string', demandOption: true }),
            async (argv) =>
              report(
                'failed',
                (await load()).markProposalFailed({
                  projectRoot: String(argv['work-dir']),
                  decisionId: String(argv.id),
                  requestedAt: String(argv['requested-at']),
                  reason: String(argv.reason),
                }),
              ),
          )
          .demandCommand(1, 'A proposal subcommand is required (show | propose | failed).')
          .strict();
      },
    )
    .demandCommand(1, 'A subcommand is required. Run with --help for the list.')
    .strict()
    .help()
    .alias('h', 'help')
    .version(false);
}

export async function runDecisionsCli(): Promise<void> {
  await buildDecisionsCli().parseAsync();
}
