/**
 * Per-PR, per-rung model spend report (AISDLC-885, AISDLC-1936, RFC-0054 OQ-14).
 *
 * A read-only view of the RFC-0050 usage ledger. The rung comes from the
 * `rung:` frontmatter of the record's agent role, the PR from the dispatch
 * board's `landing/<pr>.json` record of the record's task, and the PR state
 * from that record's history at the time of the call. Report only: nothing
 * here caps, refuses or throttles spend. Rung-3 outcomes stay in the judgment
 * log.
 *
 * @module kpi/spend
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readModelCalls, type ModelCallRecord } from '@ai-sdlc/reference';
import { DEFAULT_BOARD_DIR } from '../dispatch/board.js';
import { listLanding, type LandingRecord } from '../hierarchy/reconcile.js';
import { repoNameFor } from '../usage/attribution.js';
import { repoIdFor, selectByRepo } from '../usage/repo-id.js';
import { sanitizeLabel } from '../usage/sanitize-label.js';

export const DEVELOPER_AGENT = 'developer';
/** Rung shown for a role that declares none. */
export const UNRATED = 'unrated';
/** State of a call made before the reconciler first saw the PR. */
export const PRE_PR_STATE = 'pre-pr';
const UNATTRIBUTED = 'unattributed';
/** RFC-0049 judgment layer: no prompt file runs there, so no frontmatter carries its rung. */
const JUDGMENT_PREFIX = 'judgment:';
const JUDGMENT_RUNG = 2;

/** One ledger call, attributed to a rung and, where possible, a PR. */
export interface SpendEvent {
  ts: string;
  prNumber?: number;
  taskId?: string;
  /** Automation ladder rung 0 to 4; absent when the role declares none. */
  rung?: number;
  agent: string;
  model: string;
  /** Every input class: uncached input, cache writes and cache reads. */
  inputTokens: number;
  outputTokens: number;
  /** PR state at the time of the call. */
  state?: string;
}

/** Rung from `ai-sdlc-plugin/{agents,commands}/<agent>.md` frontmatter, or undefined. */
export function rungFromFrontmatter(dir: string, agent: string): number | undefined {
  // The role comes from the ledger; only a plain file name is ever joined into a path.
  if (!/^[\w-]+$/.test(agent)) return undefined;
  for (const sub of ['agents', 'commands']) {
    const file = join(dir, 'ai-sdlc-plugin', sub, `${agent}.md`);
    if (!existsSync(file)) continue;
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(file, 'utf8'));
    const m = fm ? /^rung:\s*(\d)\s*$/m.exec(fm[1]!) : null;
    if (m) return Number(m[1]);
  }
  return undefined;
}

/** The task's PR that was open at `ts`: the first not yet finished then, else the latest. */
function prAt(prs: LandingRecord[], ts: number): LandingRecord | undefined {
  return (
    prs.find((p) => {
      const end = p.landed ?? p.closedUnlanded;
      return end === undefined || Date.parse(end) >= ts;
    }) ?? prs.at(-1)
  );
}

function stateAt(pr: LandingRecord, ts: number): string {
  let state = PRE_PR_STATE;
  for (const h of pr.history ?? []) {
    if (Date.parse(h.ts) > ts) break;
    state = h.state;
  }
  return state;
}

export interface LoadSpendOptions {
  /** Repository root: plugin frontmatter, board and repository identity. */
  dir: string;
  /** Default: `<dir>/.ai-sdlc/dispatch`. */
  boardDir?: string;
  /** Usage ledger directory; otherwise `AI_SDLC_USAGE_DIR` then the home default. */
  usageDir?: string;
  pr?: number;
  /** Inclusive ISO lower bound. */
  since?: string;
  /** Exclusive ISO upper bound. */
  until?: string;
}

/**
 * This repository's framework calls from the usage ledger, attributed. A direct
 * report that names no repository (the judgment layer) is kept.
 */
export async function loadSpendEvents(opts: LoadSpendOptions): Promise<SpendEvent[]> {
  const root = resolve(opts.dir);
  const repoId = repoIdFor(root);
  const identity = { repoName: repoNameFor(root), ...(repoId ? { repoId } : {}) };
  const byTask = new Map<string, LandingRecord[]>();
  // listLanding is ordered by PR number, so each task's list is oldest first.
  for (const l of listLanding(opts.boardDir ?? join(root, DEFAULT_BOARD_DIR))) {
    if (l.kind !== 'task' || !l.taskId) continue;
    const key = l.taskId.toUpperCase();
    byTask.set(key, [...(byTask.get(key) ?? []), l]);
  }
  const rungs = new Map<string, number | undefined>();
  const rungOf = (agent: string): number | undefined => {
    if (agent.startsWith(JUDGMENT_PREFIX)) return JUDGMENT_RUNG;
    if (!rungs.has(agent)) rungs.set(agent, rungFromFrontmatter(root, agent));
    return rungs.get(agent);
  };
  const mine = (r: ModelCallRecord): boolean =>
    (r.repo === undefined && r.repoId === undefined && r.repoIdUnavailable !== true) ||
    selectByRepo([r], identity).records.length === 1;

  const out: SpendEvent[] = [];
  const filter = {
    scope: 'framework' as const,
    ...(opts.since ? { from: opts.since } : {}),
    ...(opts.until ? { to: opts.until } : {}),
  };
  for await (const r of readModelCalls(filter, { dir: opts.usageDir })) {
    if (!mine(r)) continue;
    const ts = Date.parse(r.ts);
    const pr = r.taskId ? prAt(byTask.get(r.taskId.toUpperCase()) ?? [], ts) : undefined;
    if (opts.pr !== undefined && pr?.pr !== opts.pr) continue;
    const agent = r.agentRole.replace(/^ai-sdlc:/, '');
    const rung = rungOf(agent);
    const t = r.tokens;
    out.push({
      ts: r.ts,
      ...(pr ? { prNumber: pr.pr, state: stateAt(pr, ts) } : {}),
      ...(r.taskId ? { taskId: r.taskId } : {}),
      ...(rung !== undefined ? { rung } : {}),
      agent,
      model: r.model,
      inputTokens: t.input + t.cacheWrite5m + t.cacheWrite1h + t.cacheRead,
      outputTokens: t.output,
    });
  }
  return out;
}

/** The calls of one rung, role, model and PR state. */
export interface SpendLine {
  rung: string;
  agent: string;
  model: string;
  state?: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface PrSpend {
  key: string;
  prNumber?: number;
  taskId?: string;
  totalTokens: number;
  byRung: Record<string, number>;
  byAgent: Record<string, number>;
  developerTokens: number;
  rung4Tokens: number;
  lines: SpendLine[];
}

export interface Distribution {
  median: number;
  p90: number;
  max: number;
}

export interface SpendReport {
  prs: PrSpend[];
  /** Calls with no task, in no PR row and no distribution. */
  unattributed?: PrSpend;
  totalTokens: number;
  totalByRung: Record<string, number>;
  total: Distribution;
  rung4: Distribution;
  developer: Distribution;
}

function dist(values: number[]): Distribution {
  if (values.length === 0) return { median: 0, p90: 0, max: 0 };
  const s = [...values].sort((a, b) => a - b);
  const at = (q: number): number => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
  return { median: at(0.5), p90: at(0.9), max: s[s.length - 1]! };
}

export function computeSpend(events: SpendEvent[]): SpendReport {
  const groups = new Map<string, PrSpend>();
  const lines = new Map<string, SpendLine>();
  const totalByRung: Record<string, number> = {};
  let totalTokens = 0;
  for (const e of events) {
    const key = e.prNumber !== undefined ? `#${e.prNumber}` : (e.taskId ?? UNATTRIBUTED);
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        ...(e.prNumber !== undefined ? { prNumber: e.prNumber } : {}),
        ...(e.taskId !== undefined ? { taskId: e.taskId } : {}),
        totalTokens: 0,
        byRung: {},
        byAgent: {},
        developerTokens: 0,
        rung4Tokens: 0,
        lines: [],
      };
      groups.set(key, g);
    }
    const t = e.inputTokens + e.outputTokens;
    const rung = e.rung === undefined ? UNRATED : String(e.rung);
    totalTokens += t;
    g.totalTokens += t;
    g.byRung[rung] = (g.byRung[rung] ?? 0) + t;
    g.byAgent[e.agent] = (g.byAgent[e.agent] ?? 0) + t;
    if (e.agent === DEVELOPER_AGENT) g.developerTokens += t;
    if (e.rung === 4) g.rung4Tokens += t;
    totalByRung[rung] = (totalByRung[rung] ?? 0) + t;

    const lineKey = JSON.stringify([key, rung, e.agent, e.model, e.state]);
    let line = lines.get(lineKey);
    if (!line) {
      line = {
        rung,
        agent: e.agent,
        model: e.model,
        ...(e.state ? { state: e.state } : {}),
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
      lines.set(lineKey, line);
      g.lines.push(line);
    }
    line.calls += 1;
    line.inputTokens += e.inputTokens;
    line.outputTokens += e.outputTokens;
  }
  const unattributed = groups.get(UNATTRIBUTED);
  groups.delete(UNATTRIBUTED);
  const prs = [...groups.values()].sort((a, b) => b.totalTokens - a.totalTokens);
  return {
    prs,
    ...(unattributed ? { unattributed } : {}),
    totalTokens,
    totalByRung,
    total: dist(prs.map((p) => p.totalTokens)),
    rung4: dist(prs.map((p) => p.rung4Tokens)),
    developer: dist(prs.map((p) => p.developerTokens)),
  };
}

const n = (v: number): string => v.toLocaleString('en-US');

const rungName = (rung: string): string => (rung === UNRATED ? UNRATED : `rung ${rung}`);

function rungLine(byRung: Record<string, number>): string {
  const keys = Object.keys(byRung).sort();
  return keys.length ? keys.map((k) => `${rungName(k)}: ${n(byRung[k]!)}`).join(', ') : 'none';
}

export function renderSpendText(report: SpendReport, detail: boolean): string {
  const lines: string[] = [];
  if (report.totalTokens === 0 && report.prs.length === 0 && !report.unattributed) {
    return 'No spend recorded.\n';
  }
  for (const p of [...report.prs, ...(report.unattributed ? [report.unattributed] : [])]) {
    lines.push(`${sanitizeLabel(p.key)}: ${n(p.totalTokens)} tokens (${rungLine(p.byRung)})`);
    lines.push(`  developer round: ${n(p.developerTokens)}`);
    if (detail) {
      for (const l of p.lines) {
        lines.push(
          `  - ${rungName(l.rung)} ${sanitizeLabel(l.agent)} ${sanitizeLabel(l.model)} ` +
            `in ${n(l.inputTokens)} out ${n(l.outputTokens)} calls ${l.calls}` +
            `${l.state ? ` state ${sanitizeLabel(l.state)}` : ''}`,
        );
      }
    }
  }
  if (report.prs.length > 1 || !detail) {
    const d = (x: Distribution): string =>
      `median ${n(x.median)}, p90 ${n(x.p90)}, max ${n(x.max)}`;
    lines.push('', `All calls: ${n(report.totalTokens)} tokens (${rungLine(report.totalByRung)})`);
    lines.push(`Total per PR: ${d(report.total)}`, `Rung-4 per PR: ${d(report.rung4)}`);
    lines.push(`Developer round per PR: ${d(report.developer)}`);
  }
  return lines.join('\n') + '\n';
}

/** Digest block: totals by rung and the five most expensive PRs. */
export function renderSpendDigestBlock(events: SpendEvent[], since: string): string {
  const r = computeSpend(events);
  const lines = ['', `## Spend since last digest (${since})`, ''];
  if (events.length === 0) return [...lines, 'None.', ''].join('\n');
  lines.push(`Totals by rung (tokens): ${rungLine(r.totalByRung)}`, '', 'Most expensive PRs:');
  for (const p of r.prs.slice(0, 5)) {
    lines.push(
      `- ${sanitizeLabel(p.key)}: ${n(p.totalTokens)} tokens (developer ${n(p.developerTokens)}, rung 4 ${n(p.rung4Tokens)})`,
    );
  }
  if (r.unattributed) {
    lines.push('', `Not attributed to a PR or task: ${n(r.unattributed.totalTokens)} tokens`);
  }
  return lines.join('\n') + '\n';
}
