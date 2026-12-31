/**
 * Operator digest of autonomous decisions (AISDLC-703, DEC-0039).
 *
 * Lists the decisions answered since a cutoff with class, chosen option, a
 * one-line rationale and how to reverse each, plus timeboxed decisions that are
 * still inside their override window. Read-only: the operator overrides with the
 * existing catalog commands (`answer`, `extend`).
 *
 * Class comes from an explicit `Class: a|b|c` line in the decision body when the
 * planner recorded one; otherwise it is derived: a timebox means class (b), no
 * timebox means class (a). Class (c) is never derived, it must be stated.
 *
 * @module decisions/operator-digest
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadDecisionsConfig, resolveTimeboxConfig } from './decisions-config.js';
import { readDecisionEvents, resolveDecisionsDir } from './event-log.js';
import { formatHumanAttentionRow, type HumanAttentionRow } from '../hierarchy/human-attention.js';
import { loadSpendEvents, renderSpendDigestBlock, type SpendEvent } from '../kpi/spend.js';
import {
  ALARM_SCOPE_PREFIX,
  countCauses,
  formatCauseCounts,
  type AlarmCause,
} from '../kpi/pr-alarms.js';
import {
  causeLabel,
  episodeViews,
  formatSpan,
  ownerTotals,
  type EpisodeView,
  type OwnerTotals,
} from '../kpi/episode-view.js';
import { scribeSuffix } from './answer-authority.js';
import { foldDecisionEvents } from './projection.js';
import type {
  AutoExpiredEvent,
  DecisionEvent,
  DecisionOpenedEvent,
  DecisionWithdrawnEvent,
  KpiAlarmEventsEvent,
  OperatorAnsweredEvent,
} from './decision-record.js';

export interface Provenance {
  commit: string;
  pr: number | null;
}

/** Looks up the merge commit and PR that put a decision record on main. */
export type ProvenanceResolver = (decisionId: string) => Provenance | null;

/**
 * Default resolver: the oldest commit reachable from `ref` that added the
 * decision's id to the event log. A record that is only in an unmerged branch
 * or PR is not reachable from main, so it resolves to null.
 */
export function gitProvenanceResolver(workDir: string, ref = 'origin/main'): ProvenanceResolver {
  return (decisionId) => {
    try {
      const out = execFileSync(
        'git',
        [
          'log',
          ref,
          '--format=%H%x09%s',
          '-S',
          `"decisionId":"${decisionId}"`,
          '--',
          '.ai-sdlc/_decisions/events.jsonl',
          '.ai-sdlc/_decisions/events',
        ],
        { cwd: workDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      )
        .trim()
        .split('\n')
        .filter(Boolean);
      const oldest = out.at(-1);
      if (!oldest) return null;
      const [commit = '', subject = ''] = oldest.split('\t');
      const pr = /\(#(\d+)\)\s*$/.exec(subject);
      return { commit, pr: pr ? Number(pr[1]) : null };
    } catch {
      return null;
    }
  };
}

/** A merged change to governance config (AISDLC-720.1). */
export interface GovernanceChange {
  commit: string;
  pr: number | null;
  subject: string;
  files: string[];
  mergedAt: string;
}

/** Lists merged commits that touched governance config since an ISO cutoff. */
export type GovernanceChangeResolver = (sinceIso: string) => GovernanceChange[];

/** Governance config pathspecs: `.ai-sdlc/` config files and the workflows. Runtime artifacts excluded. */
export const GOVERNANCE_PATHSPECS = [
  '.ai-sdlc/*.yaml',
  '.ai-sdlc/*-policy.md',
  '.ai-sdlc/*-principles.md',
  '.github/workflows',
];

/** Default resolver: commits on `ref` since the cutoff that touched governance config, with their PR. */
export function gitGovernanceChangeResolver(
  workDir: string,
  ref = 'origin/main',
): GovernanceChangeResolver {
  return (sinceIso) => {
    try {
      const out = execFileSync(
        'git',
        [
          'log',
          ref,
          `--since=${sinceIso}`,
          '--format=%x01%H%x09%cI%x09%s',
          '--name-only',
          '--',
          ...GOVERNANCE_PATHSPECS,
        ],
        { cwd: workDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
      return out
        .split('\x01')
        .filter((c) => c.trim())
        .map((chunk) => {
          const [head = '', ...rest] = chunk.split('\n');
          const [commit = '', mergedAt = '', ...subj] = head.split('\t');
          const subject = subj.join('\t');
          const pr = /\(#(\d+)\)\s*$/.exec(subject);
          return {
            commit,
            mergedAt,
            subject,
            pr: pr ? Number(pr[1]) : null,
            files: rest.map((f) => f.trim()).filter(Boolean),
          };
        });
    } catch {
      return [];
    }
  };
}

export type DecisionClass = 'a' | 'b' | 'c';

export interface DigestAnswered {
  decisionId: string;
  decisionClass: DecisionClass;
  summary: string;
  chosenOptionId: string;
  /** AISDLC-1447 — the option the framing session recommended; absent when none was recorded. */
  recommendedOptionId?: string;
  chosenDescription: string;
  rationale: string;
  answeredAt: string;
  answeredBy: string;
  /** AISDLC-1612 — the process that wrote the answer, when it differs from the principal. */
  recordedBy?: string;
  /** AISDLC-1612 — the operator prompt quote a session cited to answer in the operator's name. */
  operatorPromptQuote?: string;
  /** The quoted message is older than the decision record. */
  operatorPromptBeforeOpened?: true;
  /** AISDLC-1576 — the answer this one replaced (a reversal); absent for a first answer. */
  replaced?: { chosenOptionId: string; answeredBy: string };
  reverse: string;
  /** Detect-and-report notes for the operator; never a block. */
  flags: string[];
  /** Where the record entered main; null when it is not on main. Undefined when not checked. */
  provenance?: Provenance | null;
}

export interface DigestPending {
  decisionId: string;
  decisionClass: DecisionClass;
  summary: string;
  fallbackOptionId: string | null;
  /** AISDLC-1447 — the option the framing session recommended; absent when none was recorded. */
  recommendedOptionId?: string;
  timeboxExpiresAt: string;
  msRemaining: number;
  extend: string;
  flags: string[];
  provenance?: Provenance | null;
}

export interface DigestSuperseded {
  decisionId: string;
  summary: string;
  supersededBy: string;
  reason: string;
  supersededAt: string;
}

export interface DigestWithdrawn {
  decisionId: string;
  summary: string;
  actor: string;
  reason: string;
  withdrawnAt: string;
}

export interface OperatorDigest {
  since: string;
  generatedAt: string;
  answered: DigestAnswered[];
  /** AISDLC-1162 — decisions closed by a later one since the cutoff. */
  superseded?: DigestSuperseded[];
  /** AISDLC-1501 — decisions closed as moot since the cutoff. */
  withdrawn?: DigestWithdrawn[];
  pending: DigestPending[];
  /** Every merged change to governance config in the window, with its PR (visibility only). */
  governanceChanges?: GovernanceChange[];
  /** Open PRs that need a human (AISDLC-888); the section is omitted when empty or absent. */
  humanPrs?: HumanAttentionRow[];
  /** Model-call spend events since the cutoff (AISDLC-885); report only. */
  spend?: SpendEvent[];
  /** Default class (b) timebox in hours, from config (DEC-0059). */
  defaultTimeboxHours?: number;
  /** AISDLC-1491 — historical decisions imported since the cutoff; summarised in one line. */
  imported?: number;
  /** AISDLC-1533 — KPI breach episodes open now or opened or closed since the cutoff; omitted when none. */
  kpiEpisodes?: { episodes: EpisodeView[]; owners: OwnerTotals[] };
  /** AISDLC-1594 — per-PR flow alarms opened since the cutoff, counted by cause; omitted when none. */
  kpiAlarms?: Record<AlarmCause, number>;
  /** AISDLC-1750 — late-pr alarms the tick closed since the cutoff, counted by board event. */
  selfClosedAlarms?: Record<string, number>;
}

const CLASS_LINE = /^\s*Class:\s*\(?([abc])\)?\b/im;

export function classifyDecision(opened: DecisionOpenedEvent): DecisionClass {
  const explicit = opened.body ? CLASS_LINE.exec(opened.body) : null;
  if (explicit) return explicit[1]!.toLowerCase() as DecisionClass;
  return opened.timebox || opened.timeboxExpiresAt ? 'b' : 'a';
}

const CONTROL_SURFACE =
  /\b(hooks?|attestation|trusted[- ]reviewers?|signing[- ]key|merge (rights|gate|restriction)|governance|trust[- ]chain|branch protection|review gate|required checks?|rulesets?|agent-role|resolver defaults?|workflow gates?|CLAUDE\.md)\b/i;
// `--by` is free text, not authentication (DEC-0038): this only reports a name that is not planner or operator.
const KNOWN_AUTHOR = /^(planner|operator)(\s*\(|\s*,|$)/i;

/**
 * Detect-and-report flags. They annotate the digest and block nothing:
 * - an untagged decision that names a governance or trust-chain surface (a
 *   `--governance-change` tag puts it under the weakening-fallback rule instead),
 * - an author that is not a recognised planner or operator identity,
 * - a record that is not on main, which is not authority.
 */
export function digestFlags(
  o: DecisionOpenedEvent,
  by: string | undefined,
  provenance?: Provenance | null,
): string[] {
  const flags: string[] = [];
  const text = [o.summary, o.scope, ...o.options.map((x) => x.description)].join(' ');
  if (!o.governanceChange && CONTROL_SURFACE.test(text)) {
    flags.push('names a governance or trust-chain surface but carries no --governance-change tag');
  }
  if (by !== undefined && !KNOWN_AUTHOR.test(by)) {
    flags.push(`author "${by}" is not a recognised planner or operator identity`);
  }
  if (provenance === null) {
    flags.push('record is not on main, so it is not authority yet');
  }
  return flags;
}

function oneLine(text: string | undefined, max = 160): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

type Answer = OperatorAnsweredEvent | AutoExpiredEvent;

export function buildOperatorDigest(
  events: DecisionEvent[],
  sinceIso: string,
  now: Date = new Date(),
  resolveProvenance?: ProvenanceResolver,
): OperatorDigest {
  const since = Date.parse(sinceIso);
  const opened = new Map<string, DecisionOpenedEvent>();
  const answers = new Map<string, Answer>();
  const replacedAnswers = new Map<string, Answer>();
  const expiry = new Map<string, string>();
  const supers = new Map<string, { supersededBy: string; reason: string; ts: string }>();

  const withdrawals = new Map<string, DecisionWithdrawnEvent>();

  // AISDLC-1491: imported historical records are counted once by import time, never listed; with
  // no entry in `opened`, their answer and superseded events are skipped below.
  let imported = 0;
  // AISDLC-1750: alarms the tick closed itself are counted by cause, not listed as answers.
  const selfClosedEvents = new Map<string, KpiAlarmEventsEvent>();
  for (const ev of events) {
    if (ev.type === 'kpi-alarm-events' && (ev as KpiAlarmEventsEvent).closing) {
      selfClosedEvents.set(ev.decisionId, ev as KpiAlarmEventsEvent);
    }
    if (ev.type === 'decision-opened') {
      const o = ev as DecisionOpenedEvent;
      if (o.source === 'historical-import') {
        if (o.importedFrom && Date.parse(o.importedFrom.importedAt) > since) imported += 1;
        continue;
      }
      opened.set(o.decisionId, o);
      if (o.timeboxExpiresAt) expiry.set(o.decisionId, o.timeboxExpiresAt);
    } else if (ev.type === 'timebox-extended') {
      expiry.set(ev.decisionId, (ev as { newTimeboxExpiresAt: string }).newTimeboxExpiresAt);
    } else if (ev.type === 'superseded') {
      const sv = ev as { supersededBy: string; reason: string };
      supers.set(ev.decisionId, { supersededBy: sv.supersededBy, reason: sv.reason, ts: ev.ts });
    } else if (ev.type === 'decision-withdrawn') {
      withdrawals.set(ev.decisionId, ev as DecisionWithdrawnEvent);
    } else if (ev.type === 'operator-answered' || ev.type === 'auto-expired') {
      const before = answers.get(ev.decisionId);
      if (before !== undefined) replacedAnswers.set(ev.decisionId, before);
      answers.set(ev.decisionId, ev as Answer);
    }
  }
  // AISDLC-1501: as in the projection, whichever closed the decision first stands.
  for (const [id, wv] of withdrawals) {
    const closedAt = [answers.get(id)?.ts, supers.get(id)?.ts];
    if (closedAt.some((ts) => ts !== undefined && Date.parse(ts) <= Date.parse(wv.ts))) {
      withdrawals.delete(id);
    } else {
      answers.delete(id);
      supers.delete(id);
    }
  }

  const answered: DigestAnswered[] = [];
  for (const [id, ans] of answers) {
    if (selfClosedEvents.has(id)) continue;
    const o = opened.get(id);
    if (!o || !(Date.parse(ans.ts) > since)) continue;
    const chosen = o.options.find((opt) => opt.id === ans.chosenOptionId);
    const others = o.options.filter((opt) => opt.id !== ans.chosenOptionId);
    const alt = others[0]?.id ?? '<option>';
    const provenance = resolveProvenance ? resolveProvenance(id) : undefined;
    const author = ans.type === 'auto-expired' ? o.by : ans.by;
    answered.push({
      decisionId: id,
      decisionClass: classifyDecision(o),
      summary: oneLine(o.summary),
      chosenOptionId: ans.chosenOptionId,
      ...(o.recommendedOptionId !== undefined
        ? { recommendedOptionId: o.recommendedOptionId }
        : {}),
      chosenDescription: oneLine(chosen?.description),
      rationale: oneLine(ans.rationale),
      answeredAt: ans.ts,
      answeredBy: ans.type === 'auto-expired' ? 'auto-expired' : (ans.by ?? 'unknown'),
      ...(ans.type === 'operator-answered' && ans.recordedBy && ans.recordedBy !== ans.by
        ? { recordedBy: ans.recordedBy }
        : {}),
      ...(ans.type === 'operator-answered' && ans.operatorPrompt
        ? {
            operatorPromptQuote: ans.operatorPrompt.quote,
            ...(ans.operatorPrompt.beforeOpened
              ? { operatorPromptBeforeOpened: true as const }
              : {}),
          }
        : {}),
      ...(replacedAnswers.has(id)
        ? {
            replaced: {
              chosenOptionId: replacedAnswers.get(id)!.chosenOptionId,
              answeredBy:
                replacedAnswers.get(id)!.type === 'auto-expired'
                  ? 'auto-expired'
                  : (replacedAnswers.get(id)!.by ?? 'unknown'),
            },
          }
        : {}),
      flags: digestFlags(o, author ?? 'unknown', provenance),
      ...(provenance !== undefined ? { provenance } : {}),
      reverse:
        `cli-decisions answer ${id} ${alt} --by operator --rationale "<why>" --file --pr ` +
        `(then undo what the chosen option applied; ${
          o.reversible === false ? 'marked hard to reverse' : 'reversible'
        })`,
    });
  }
  answered.sort((a, b) => a.answeredAt.localeCompare(b.answeredAt));

  const pending: DigestPending[] = [];
  for (const [id, o] of opened) {
    const exp = expiry.get(id);
    if (answers.has(id) || supers.has(id) || withdrawals.has(id) || !exp) continue;
    const ms = Date.parse(exp) - now.getTime();
    if (!(ms > 0)) continue;
    const pendingProvenance = resolveProvenance ? resolveProvenance(id) : undefined;
    pending.push({
      decisionId: id,
      decisionClass: classifyDecision(o),
      summary: oneLine(o.summary),
      fallbackOptionId: o.autonomousFallbackOptionId ?? null,
      ...(o.recommendedOptionId !== undefined
        ? { recommendedOptionId: o.recommendedOptionId }
        : {}),
      timeboxExpiresAt: exp,
      msRemaining: ms,
      flags: digestFlags(o, o.by ?? 'unknown', pendingProvenance),
      ...(pendingProvenance !== undefined ? { provenance: pendingProvenance } : {}),
      extend: `cli-decisions answer ${id} <option> --by <who> --rationale "<why>" to override now, or cli-decisions extend ${id} --timebox <duration>`,
    });
  }
  pending.sort((a, b) => a.msRemaining - b.msRemaining);

  const superseded: DigestSuperseded[] = [];
  for (const [id, sv] of supers) {
    const o = opened.get(id);
    if (!o || !(Date.parse(sv.ts) > since)) continue;
    superseded.push({
      decisionId: id,
      summary: oneLine(o.summary),
      supersededBy: sv.supersededBy,
      reason: oneLine(sv.reason),
      supersededAt: sv.ts,
    });
  }
  superseded.sort((a, b) => a.supersededAt.localeCompare(b.supersededAt));

  const withdrawn: DigestWithdrawn[] = [];
  for (const [id, wv] of withdrawals) {
    const o = opened.get(id);
    if (!o || !(Date.parse(wv.ts) > since)) continue;
    withdrawn.push({
      decisionId: id,
      summary: oneLine(o.summary),
      actor: wv.by,
      reason: oneLine(wv.reason),
      withdrawnAt: wv.ts,
    });
  }
  withdrawn.sort((a, b) => a.withdrawnAt.localeCompare(b.withdrawnAt));

  const episodes = episodeViews([...foldDecisionEvents(events).values()]).filter(
    (v) =>
      v.state === 'open' ||
      Date.parse(v.openedAt) > since ||
      (v.closedAt !== undefined && Date.parse(v.closedAt) > since),
  );

  const alarmCauses = [...foldDecisionEvents(events).values()]
    .filter((d) => d.metadata.scope.startsWith(ALARM_SCOPE_PREFIX))
    .filter((d) => Date.parse(d.metadata.created) > since)
    .map((d) => d.metadata.scope.slice(ALARM_SCOPE_PREFIX.length));

  // AISDLC-1750: one count per kind of event listed on each record the tick closed itself.
  const selfClosed: Record<string, number> = {};
  for (const [id, listed] of selfClosedEvents) {
    if (Date.parse(listed.ts) <= since || !answers.has(id)) continue;
    const kinds = new Set<string>(listed.events.map((e) => e.kind));
    for (const k of kinds.size ? kinds : ['none listed']) {
      selfClosed[k] = (selfClosed[k] ?? 0) + 1;
    }
  }

  return {
    since: sinceIso,
    generatedAt: now.toISOString(),
    answered,
    superseded,
    withdrawn,
    pending,
    ...(imported > 0 ? { imported } : {}),
    ...(episodes.length > 0 ? { kpiEpisodes: { episodes, owners: ownerTotals(episodes) } } : {}),
    ...(alarmCauses.length > 0 ? { kpiAlarms: countCauses(alarmCauses) } : {}),
    ...(Object.keys(selfClosed).length > 0 ? { selfClosedAlarms: selfClosed } : {}),
  };
}

/** The "KPI episodes" section; none when there are no episodes. */
export function renderKpiEpisodesSection(d: OperatorDigest): string[] {
  const alarms = d.kpiAlarms
    ? [`## KPI alarms by cause`, '', formatCauseCounts(d.kpiAlarms), '']
    : [];
  if (d.selfClosedAlarms) {
    const counts = Object.entries(d.selfClosedAlarms)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, n]) => `${k} ${n}`)
      .join(', ');
    alarms.push('## Self-closed late-pr alarms by cause', '', counts, '');
  }
  if (!d.kpiEpisodes) return alarms;
  const { episodes, owners } = d.kpiEpisodes;
  const lines = [`## KPI episodes (${episodes.length})`, ''];
  for (const e of episodes) {
    lines.push(
      `- **${e.id}** ${e.kpi} (owner ${e.owner}${e.reopen ? ', reopened' : ''}): ${e.state}, opened ${e.openedAt}${e.closedAt ? `, closed ${e.closedAt}` : ''}`,
      `  - cause: ${causeLabel(e)}`,
      `  - mitigations: ${e.mitigations.length ? e.mitigations.map((m) => oneLine(m)).join('; ') : 'none recorded'}`,
      `  - time to acknowledge: ${formatSpan(e.timeToAcknowledgeMs)}; time to recover: ${e.timeToRecoverMs === undefined ? (e.state === 'open' ? 'still open' : 'none') : formatSpan(e.timeToRecoverMs)}`,
    );
  }
  lines.push('', 'Per owner:');
  for (const o of owners) {
    lines.push(
      `- ${o.owner}: ${o.opened} opened, median time to acknowledge ${formatSpan(o.medianTimeToAcknowledgeMs)}, median time to recover ${formatSpan(o.medianTimeToRecoverMs)}, ${o.reopens} reopened`,
    );
  }
  lines.push('', ...alarms);
  return lines;
}

function describeProvenance(p: Provenance | null, author: string | undefined): string {
  const where = p
    ? `${p.pr !== null ? `PR #${p.pr}, ` : ''}commit ${p.commit.slice(0, 8)}`
    : 'NOT on main';
  return `${where}${author ? `, claimed author ${author}` : ''} (--by is not authentication)`;
}

export function renderOperatorDigestMarkdown(d: OperatorDigest): string {
  const lines = [`# Operator digest`, ``, `Since ${d.since} (generated ${d.generatedAt})`, ``];
  if (d.defaultTimeboxHours !== undefined) {
    lines.push(
      `Default timebox: ${d.defaultTimeboxHours} hours. A weakening option never applies itself when a timebox lapses.`,
      ``,
    );
  }
  lines.push(`## Decided (${d.answered.length})`, ``);
  if (d.answered.length === 0) lines.push('None.', '');
  for (const a of d.answered) {
    lines.push(
      `- **${a.decisionId}** (class ${a.decisionClass}) ${a.summary}`,
      `  - chose \`${a.chosenOptionId}\`: ${a.chosenDescription} (by ${a.answeredBy}${scribeSuffix(a.answeredBy, a.recordedBy)})`,
      ...(a.operatorPromptQuote !== undefined
        ? [
            `  - operator prompt: "${a.operatorPromptQuote}"${a.operatorPromptBeforeOpened ? ' (said before this record was written; check that it matches)' : ''}`,
          ]
        : []),
      ...(a.replaced !== undefined
        ? [
            `  - reversed: replaced \`${a.replaced.chosenOptionId}\` (by ${a.replaced.answeredBy}); current answer by ${a.answeredBy}`,
          ]
        : []),
      ...(a.recommendedOptionId !== undefined
        ? [`  - recommended: \`${a.recommendedOptionId}\``]
        : []),
      `  - why: ${a.rationale || '(none recorded)'}`,
      ...(a.provenance !== undefined
        ? [`  - record: ${describeProvenance(a.provenance, a.answeredBy)}`]
        : []),
      `  - reverse: ${a.reverse}`,
      ...a.flags.map((f) => `  - FLAG: ${f}`),
    );
  }
  if (d.imported !== undefined && d.imported > 0) {
    lines.push('', `## Imported historical decisions: ${d.imported}`);
  }
  if (d.superseded !== undefined && d.superseded.length > 0) {
    lines.push('', `## Superseded (${d.superseded.length})`, '');
    for (const sv of d.superseded) {
      lines.push(
        `- **${sv.decisionId}** ${sv.summary}`,
        `  - superseded by ${sv.supersededBy}: ${sv.reason}`,
      );
    }
  }
  if (d.withdrawn !== undefined && d.withdrawn.length > 0) {
    lines.push('', `## Withdrawn (${d.withdrawn.length})`, '');
    for (const wv of d.withdrawn) {
      lines.push(
        `- **${wv.decisionId}** ${wv.summary}`,
        `  - withdrawn by ${wv.actor}: ${wv.reason}`,
        `  - reverse: re-add the question with cli-decisions add`,
      );
    }
  }
  if (d.governanceChanges !== undefined) {
    lines.push('', `## Governance config changes merged (${d.governanceChanges.length})`, '');
    if (d.governanceChanges.length === 0) lines.push('None.');
    for (const g of d.governanceChanges) {
      lines.push(
        `- ${g.pr !== null ? `PR #${g.pr}` : 'no PR'}, commit ${g.commit.slice(0, 8)}: ${g.subject}`,
        `  - files: ${g.files.join(', ')}`,
      );
    }
  }
  if (d.humanPrs && d.humanPrs.length > 0) {
    lines.push('', `## PRs needing a human (${d.humanPrs.length})`, '');
    for (const r of d.humanPrs) {
      lines.push(`- ${formatHumanAttentionRow(r)}${r.stalled ? ' (older than 24h)' : ''}`);
    }
  }
  lines.push('', `## Timeboxed, still open (${d.pending.length})`, '');
  if (d.pending.length === 0) lines.push('None.', '');
  for (const p of d.pending) {
    const hours = Math.max(1, Math.round(p.msRemaining / 3_600_000));
    lines.push(
      `- **${p.decisionId}** (class ${p.decisionClass}) ${p.summary}`,
      `  - applies \`${p.fallbackOptionId ?? 'nothing (no fallback)'}\` in about ${hours}h (${p.timeboxExpiresAt})`,
      ...(p.recommendedOptionId !== undefined
        ? [`  - recommended: \`${p.recommendedOptionId}\``]
        : []),
      `  - override: ${p.extend}`,
      ...(p.provenance !== undefined
        ? [`  - record: ${describeProvenance(p.provenance, undefined)}`]
        : []),
      ...p.flags.map((f) => `  - FLAG: ${f}`),
    );
  }
  lines.push('');
  lines.push(...renderKpiEpisodesSection(d));
  if (d.spend !== undefined) lines.push(renderSpendDigestBlock(d.spend, d.since));
  return lines.join('\n');
}

export interface RunOperatorDigestOpts {
  workDir: string;
  /** ISO cutoff; when absent the last --mark time, else 24h before `now`. */
  since?: string;
  /** Record `now` as the last-digest time after building the digest. */
  mark?: boolean;
  now?: Date;
  /** Where records entered main; defaults to git history of origin/main. */
  provenance?: ProvenanceResolver;
  /** Merged governance-config changes; defaults to git history of origin/main. */
  governanceChanges?: GovernanceChangeResolver;
  /** Rows of PRs needing a human, from the shared classifier; omitted when not supplied. */
  humanPrs?: (now: Date) => HumanAttentionRow[];
}

/** Build the digest from the event log, resolving the cutoff from the marker file. */
export function runOperatorDigest(opts: RunOperatorDigestOpts): OperatorDigest {
  const now = opts.now ?? new Date();
  const dir = resolveDecisionsDir(opts.workDir);
  const markerPath = join(dir, 'last-digest.json');
  let since = opts.since ?? '';
  if (since && Number.isNaN(Date.parse(since))) {
    throw new Error(`--since "${since}" is not an ISO timestamp, for example 2026-10-01T00:00:00Z`);
  }
  if (!since && existsSync(markerPath)) {
    try {
      since = String(JSON.parse(readFileSync(markerPath, 'utf8')).at ?? '');
      // A marker in the future would hide decisions from the next digest: ignore it.
      if (Date.parse(since) > now.getTime()) since = '';
    } catch {
      since = '';
    }
  }
  if (!since || Number.isNaN(Date.parse(since))) {
    since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  }
  // Read after fixing `now`, so the marker never skips an event appended mid-run.
  const digest = buildOperatorDigest(
    readDecisionEvents({ workDir: opts.workDir }).events,
    since,
    now,
    opts.provenance ?? gitProvenanceResolver(opts.workDir),
  );
  digest.defaultTimeboxHours = resolveTimeboxConfig(
    loadDecisionsConfig({ workDir: opts.workDir }),
  ).defaultHours;
  digest.governanceChanges = (opts.governanceChanges ?? gitGovernanceChangeResolver(opts.workDir))(
    since,
  );
  const humanPrs = opts.humanPrs?.(now) ?? [];
  if (humanPrs.length > 0) digest.humanPrs = humanPrs;
  if (opts.mark) writeDigestMark(opts.workDir, digest.generatedAt);
  return digest;
}

/** Add the spend of the digest window, read from the usage ledger. */
export async function attachSpend(
  digest: OperatorDigest,
  workDir: string,
  opts: { usageDir?: string; boardDir?: string } = {},
): Promise<OperatorDigest> {
  digest.spend = await loadSpendEvents({
    dir: workDir,
    since: digest.since,
    until: digest.generatedAt,
    ...opts,
  });
  return digest;
}

/** Record `atIso` as the last-digest time (`operator-digest --mark`). */
export function writeDigestMark(workDir: string, atIso: string): void {
  const dir = resolveDecisionsDir(workDir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'last-digest.json'), JSON.stringify({ at: atIso }) + '\n');
}
