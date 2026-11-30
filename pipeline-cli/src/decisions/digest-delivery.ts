/**
 * Operator digest delivery (AISDLC-1446, RFC-0049 OQ-9, DEC-0437).
 *
 * Every question settled without the operator becomes one entry of a report the operator goes
 * through in one sitting, with a one-press reverse and an OK per entry:
 *
 * - auto-answers: `operator-answered` events whose `--by` is `judgment:<provider>@<model>`;
 * - session-decided records: decisions filed after an AISDLC-1443 check-3 deny, linked by
 *   `--context-ref question-gate:<questionId>` and answered by someone other than the operator;
 * - already-decided denials: AISDLC-1443 check-2 records in the question-gate log.
 *
 * The producer runs on the dispatch tick. At the end of a 5-hour budget window it delivers when at
 * least N entries built up since the last delivery; otherwise once a day at a configured local
 * time. An empty digest is never delivered. Each delivery writes the HTML report and its JSON under
 * `.ai-sdlc/artifacts/_operator-digest/`, types one line through the configured channel, writes
 * `.ai-sdlc/state/operator-digest/last-delivery.json` and marks the operator digest. The judgment
 * runtime reads that record through {@link lastDigestDelivery} (AISDLC-1445 AC #4).
 *
 * @module decisions/digest-delivery
 */

import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadDecisionsConfig,
  resolveDigestConfig,
  type DigestChannelName,
} from './decisions-config.js';
import type {
  DecisionEvent,
  DecisionOpenedEvent,
  OperatorAnsweredEvent,
} from './decision-record.js';
import { now as clockNow } from '../clock.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board.js';
import { writeMessageRequest } from '../hierarchy/message-request.js';
import { readDecisionEvents } from './event-log.js';
import { writeDigestMark } from './operator-digest.js';

/** Max age of a delivery that still counts as delivered for the judgment runtime (OQ-9). */
export const DIGEST_FRESH_HOURS = 26;
/** Lookback when no delivery was ever recorded. */
const FIRST_LOOKBACK_MS = 7 * 24 * 3_600_000;
/** Context-ref prefix a check-3 deny tells the session to file its record with. */
export const QUESTION_GATE_CONTEXT_PREFIX = 'question-gate:';

export function digestReportDir(projectRoot: string): string {
  return join(projectRoot, '.ai-sdlc', 'artifacts', '_operator-digest');
}

export function digestStateDir(projectRoot: string): string {
  return join(projectRoot, '.ai-sdlc', 'state', 'operator-digest');
}

function gateLogDir(projectRoot: string): string {
  return join(projectRoot, '.ai-sdlc', 'artifacts', '_question-gate');
}

// ── Delivery record ──────────────────────────────────────────────────────────

export interface DigestDeliveryRecord {
  schema: 1;
  deliveredAt: string;
  entries: number;
  report: string;
  channel: string;
}

/** The last delivery record, or null when the file is missing or malformed. */
export function lastDigestDelivery(projectRoot: string): DigestDeliveryRecord | null {
  try {
    const raw = JSON.parse(
      readFileSync(join(digestStateDir(projectRoot), 'last-delivery.json'), 'utf8'),
    ) as Partial<DigestDeliveryRecord>;
    if (
      raw?.schema !== 1 ||
      typeof raw.deliveredAt !== 'string' ||
      Number.isNaN(Date.parse(raw.deliveredAt)) ||
      typeof raw.entries !== 'number' ||
      typeof raw.report !== 'string' ||
      typeof raw.channel !== 'string'
    ) {
      return null;
    }
    return raw as DigestDeliveryRecord;
  } catch {
    return null;
  }
}

// ── Entries ──────────────────────────────────────────────────────────────────

export type DigestEntryKind = 'auto-answer' | 'session-decided' | 'already-decided';
export type DigestEntryStatus = 'pending' | 'reviewed' | 'vetoed' | 'veto-failed';

export interface DigestStep {
  step: string;
  ok: boolean;
  detail: string;
}

export interface DigestEntry {
  /** `DEC-NNNN` for a decision entry, `q:<questionId>` for an already-decided denial. */
  id: string;
  kind: DigestEntryKind;
  at: string;
  session: string;
  question: string;
  chosenOptionId: string;
  chosenDescription: string;
  basis: string;
  /** The decision answered (auto-answer, session-decided) or matched (already-decided). */
  decisionId: string;
  /** Options a reverse may pick; empty for an already-decided denial. */
  alternatives: string[];
  status: DigestEntryStatus;
  steps?: DigestStep[];
  reviewedAt?: string;
}

/** One record of the AISDLC-1443 question-gate log (the fields read here). */
export interface GateLogRecord {
  ts: string;
  sessionId?: string;
  sessionName?: string | null;
  role?: string | null;
  questionId?: string;
  questionHead?: string;
  check?: string;
  outcome?: string;
  basis?: string | null;
}

/** Gate log records at or after `sinceIso`, read from the per-day files. */
export function readGateLog(projectRoot: string, sinceIso: string): GateLogRecord[] {
  const dir = gateLogDir(projectRoot);
  if (!existsSync(dir)) return [];
  const sinceDay = sinceIso.slice(0, 10);
  const out: GateLogRecord[] = [];
  for (const f of readdirSync(dir).sort()) {
    const m = /^log-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(f);
    if (!m || m[1]! < sinceDay) continue;
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as GateLogRecord;
        if (typeof r.ts === 'string') out.push(r);
      } catch {
        /* a torn line is skipped */
      }
    }
  }
  return out;
}

const PROBABILITY = /\b(?:probability|p)\s*[=:]?\s*(0?\.\d+|1(?:\.0+)?)\b/i;

function sessionOf(r: GateLogRecord | undefined): string {
  if (!r) return 'unknown';
  return r.sessionName || r.role || r.sessionId || 'unknown';
}

/** Every decision settled without the operator after `sinceIso`, oldest first. */
export function collectDigestEntries(
  events: DecisionEvent[],
  gate: GateLogRecord[],
  sinceIso: string,
): DigestEntry[] {
  const since = Date.parse(sinceIso);
  const opened = new Map<string, DecisionOpenedEvent>();
  const answered = new Map<string, OperatorAnsweredEvent>();
  for (const ev of events) {
    if (ev.type === 'decision-opened') opened.set(ev.decisionId, ev as DecisionOpenedEvent);
    else if (ev.type === 'operator-answered')
      answered.set(ev.decisionId, ev as OperatorAnsweredEvent);
  }
  const gateByQuestion = new Map<string, GateLogRecord>();
  for (const r of gate) if (r.questionId) gateByQuestion.set(r.questionId, r);

  const entries: DigestEntry[] = [];
  const decisionEntry = (
    ans: OperatorAnsweredEvent,
    o: DecisionOpenedEvent,
    kind: DigestEntryKind,
    session: string,
    basis: string,
  ): DigestEntry => ({
    id: ans.decisionId,
    kind,
    at: ans.ts,
    session,
    question: o.summary,
    chosenOptionId: ans.chosenOptionId,
    chosenDescription: o.options.find((x) => x.id === ans.chosenOptionId)?.description ?? '',
    basis,
    decisionId: ans.decisionId,
    alternatives: o.options.map((x) => x.id).filter((id) => id !== ans.chosenOptionId),
    status: 'pending',
  });

  for (const ev of events) {
    if (ev.type !== 'operator-answered' || !(Date.parse(ev.ts) > since)) continue;
    const ans = ev as OperatorAnsweredEvent;
    const o = opened.get(ans.decisionId);
    if (!o) continue;
    const by = ans.by ?? '';
    if (by.startsWith('judgment:')) {
      const p = PROBABILITY.exec(ans.rationale ?? '');
      entries.push(
        decisionEntry(
          ans,
          o,
          'auto-answer',
          ans.surfacingAgent ?? ans.contextRef ?? 'unknown',
          `${by}${p ? `, probability ${p[1]}` : ''}`,
        ),
      );
    } else if (o.contextRef?.startsWith(QUESTION_GATE_CONTEXT_PREFIX) && !/^operator\b/i.test(by)) {
      const g = gateByQuestion.get(o.contextRef.slice(QUESTION_GATE_CONTEXT_PREFIX.length));
      entries.push(
        decisionEntry(
          ans,
          o,
          'session-decided',
          g ? sessionOf(g) : by || 'unknown',
          'session decided (class a)',
        ),
      );
    }
  }

  for (const r of gate) {
    if (r.check !== 'already-decided' || r.outcome !== 'deny' || !(Date.parse(r.ts) > since)) {
      continue;
    }
    const dec = r.basis ?? '';
    const o = opened.get(dec);
    const chosen = answered.get(dec)?.chosenOptionId ?? '';
    entries.push({
      id: `q:${r.questionId ?? r.ts}`,
      kind: 'already-decided',
      at: r.ts,
      session: sessionOf(r),
      question: r.questionHead ?? '',
      chosenOptionId: chosen,
      chosenDescription: o?.options.find((x) => x.id === chosen)?.description ?? '',
      basis: `already decided by ${dec || 'an unnamed decision'}`,
      decisionId: dec,
      alternatives: [],
      status: 'pending',
    });
  }
  return entries.sort((a, b) => a.at.localeCompare(b.at));
}

// ── Report ───────────────────────────────────────────────────────────────────

export interface DigestReport {
  schema: 1;
  generatedAt: string;
  since: string;
  reason: 'window' | 'daily';
  /** Absolute path of the `cli-decisions` bin the report's commands run. */
  bin: string;
  workDir: string;
  /** Dispatch board the tick ran with; a veto message is queued there. Default `<workDir>/.ai-sdlc/dispatch`. */
  boardDir?: string;
  entries: DigestEntry[];
}

const DEFAULT_BIN = fileURLToPath(new URL('../../bin/cli-decisions.mjs', import.meta.url));

function esc(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function shellQuote(s: string): string {
  return /^[\w./:@-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`;
}

/** The one command a button of the report copies: review one entry of this report. */
export function reviewCommand(
  report: DigestReport,
  reportJson: string,
  entryId: string,
  action: 'reverse' | 'ok',
  optionId?: string,
): string {
  return [
    'node',
    report.bin,
    '--work-dir',
    report.workDir,
    'digest-review',
    '--report',
    reportJson,
    '--entry',
    entryId,
    '--action',
    action,
    ...(optionId ? ['--option', optionId] : []),
  ]
    .map(shellQuote)
    .join(' ');
}

/** The interactive HTML report; each button copies one ready-to-run command. */
export function renderDigestHtml(report: DigestReport, reportJson: string): string {
  const rows = report.entries.map((e) => {
    const reverse =
      e.kind === 'already-decided'
        ? [
            `<button data-cmd="${esc(reviewCommand(report, reportJson, e.id, 'reverse'))}">Reverse: not a duplicate</button>`,
          ]
        : e.alternatives.map(
            (alt) =>
              `<button data-cmd="${esc(reviewCommand(report, reportJson, e.id, 'reverse', alt))}">Reverse to ${esc(alt)}</button>`,
          );
    const steps = (e.steps ?? [])
      .map(
        (s) =>
          `<li class="${s.ok ? 'ok' : 'fail'}">${esc(s.step)}: ${s.ok ? 'done' : 'FAILED'} ${esc(s.detail)}</li>`,
      )
      .join('');
    return `<tr class="${e.status}">
<td>${esc(e.at)}</td><td>${esc(e.session)}</td><td>${esc(e.question)}</td>
<td><code>${esc(e.chosenOptionId)}</code> ${esc(e.chosenDescription)}</td><td>${esc(e.basis)}</td>
<td>${esc(e.status)}${steps ? `<ul>${steps}</ul>` : ''}</td>
<td>${[...reverse, `<button data-cmd="${esc(reviewCommand(report, reportJson, e.id, 'ok'))}">OK</button>`].join(' ')}</td>
</tr>`;
  });
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Operator digest ${esc(report.generatedAt)}</title>
<style>
body{font-family:system-ui,sans-serif;margin:1.5rem}table{border-collapse:collapse;width:100%}
td,th{border:1px solid #ccc;padding:.4rem;vertical-align:top;text-align:left}
tr.vetoed{background:#fde2e2}tr.reviewed{background:#e2f5e2}tr.veto-failed{background:#fff3cd}
li.fail{color:#a00;font-weight:bold}button{margin:.1rem;cursor:pointer}
</style></head>
<body>
<h1>Operator digest</h1>
<p>${report.entries.length} decisions settled without you since ${esc(report.since)} (delivered ${esc(report.generatedAt)}, ${esc(report.reason)}).
Each button copies one command; paste it in a terminal to run it. A reverse re-renders this report; an entry is marked vetoed only when every step succeeded.</p>
<table>
<tr><th>Time</th><th>Session</th><th>Question</th><th>Chosen</th><th>Basis</th><th>Status</th><th>Action</th></tr>
${rows.join('\n')}
</table>
<p id="copied"></p>
<script>
for (const b of document.querySelectorAll('button[data-cmd]')) {
  b.addEventListener('click', () => {
    navigator.clipboard.writeText(b.dataset.cmd).then(
      () => { document.getElementById('copied').textContent = 'Copied: ' + b.dataset.cmd; },
      () => { window.prompt('Copy this command', b.dataset.cmd); },
    );
  });
}
</script>
</body>
</html>
`;
}

function writeReport(report: DigestReport, jsonPath: string): string {
  const htmlPath = jsonPath.replace(/\.json$/, '.html');
  mkdirSync(dirname(jsonPath), { recursive: true });
  writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n');
  writeFileSync(htmlPath, renderDigestHtml(report, jsonPath));
  return htmlPath;
}

// ── Channels ─────────────────────────────────────────────────────────────────

/** Delivers one line; throws when it cannot. */
export type DigestChannel = (line: string) => void;

/** Command runner for the `notify` channel (the platform notifier). */
export type NotifyRunner = (cmd: string, args: string[]) => { status: number | null };

/** The built-in notification: `osascript` on macOS, `notify-send` elsewhere. */
export function notifyChannel(
  run: NotifyRunner = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }),
  platform: NodeJS.Platform = process.platform,
): DigestChannel {
  return (line) => {
    const r =
      platform === 'darwin'
        ? run('osascript', [
            '-e',
            `display notification ${JSON.stringify(line)} with title "ai-sdlc operator digest"`,
          ])
        : run('notify-send', ['ai-sdlc operator digest', line]);
    if (r.status !== 0) throw new Error(`notification exited ${String(r.status)}`);
  };
}

// ── Producer ─────────────────────────────────────────────────────────────────

interface ProducerState {
  /** The 5-hour window end seen last; its passing is a window end. */
  windowResetsAt?: string;
  /** Local date (YYYY-MM-DD) whose daily delivery time was handled. */
  dailyDoneOn?: string;
}

function readState(projectRoot: string): ProducerState {
  try {
    return JSON.parse(
      readFileSync(join(digestStateDir(projectRoot), 'producer.json'), 'utf8'),
    ) as ProducerState;
  } catch {
    return {};
  }
}

function localDate(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function minutesOf(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 9 * 60;
}

export interface DigestProducerDeps {
  workDir: string;
  now: Date;
  /** `fiveHour.resetsAt` of the latest usage sample, when known. */
  windowResetsAt?: string;
  /** Channel implementations by name; the configured one is used. */
  channels: Partial<Record<DigestChannelName, DigestChannel>>;
  /** Replaces the decision event read (tests). */
  events?: () => DecisionEvent[];
  bin?: string;
  /** Dispatch board directory, recorded in the report for the veto message queue. */
  boardDir?: string;
}

export interface DigestProducerResult {
  entries: number;
  delivered?: DigestDeliveryRecord;
  reason?: 'window' | 'daily';
  error?: string;
}

/** One producer pass; the dispatch tick calls it once per tick. */
export function runDigestProducer(deps: DigestProducerDeps): DigestProducerResult {
  const { workDir, now } = deps;
  const cfg = resolveDigestConfig(loadDecisionsConfig({ workDir }));
  const before = readState(workDir);
  const state: ProducerState = { ...before };
  const last = lastDigestDelivery(workDir);
  const since = last?.deliveredAt ?? new Date(now.getTime() - FIRST_LOOKBACK_MS).toISOString();
  const events = deps.events ? deps.events() : readDecisionEvents({ workDir }).events;
  const entries = collectDigestEntries(events, readGateLog(workDir, since), since);

  const windowEnded =
    state.windowResetsAt !== undefined && Date.parse(state.windowResetsAt) <= now.getTime();
  const today = localDate(now);
  const dailyDue =
    state.dailyDoneOn !== today &&
    now.getHours() * 60 + now.getMinutes() >= minutesOf(cfg.dailyTime);
  let reason: 'window' | 'daily' | undefined;
  if (windowEnded && entries.length >= cfg.minEntries) reason = 'window';
  else if (dailyDue && entries.length > 0) reason = 'daily';

  const result: DigestProducerResult = { entries: entries.length };
  let ok = true;
  if (reason) {
    result.reason = reason;
    try {
      result.delivered = deliver(deps, cfg.channel, entries, since, reason);
    } catch (err) {
      ok = false;
      result.error = err instanceof Error ? err.message : String(err);
    }
  }
  // A failed delivery leaves the due window or day pending, so the next tick retries.
  if (ok) {
    if (windowEnded) delete state.windowResetsAt;
    // The daily slot is spent only by a delivery; entries arriving after an empty slot go out that day.
    if (dailyDue && reason) state.dailyDoneOn = today;
  }
  if (deps.windowResetsAt && Date.parse(deps.windowResetsAt) > now.getTime()) {
    if (!windowEnded || ok) state.windowResetsAt = deps.windowResetsAt;
  }
  if (JSON.stringify(state) !== JSON.stringify(before)) {
    mkdirSync(digestStateDir(workDir), { recursive: true });
    writeFileSync(join(digestStateDir(workDir), 'producer.json'), JSON.stringify(state) + '\n');
  }
  return result;
}

function deliver(
  deps: DigestProducerDeps,
  channelName: DigestChannelName,
  entries: DigestEntry[],
  since: string,
  reason: 'window' | 'daily',
): DigestDeliveryRecord {
  const channel = deps.channels[channelName];
  if (!channel) throw new Error(`digest channel "${channelName}" is not available`);
  const generatedAt = deps.now.toISOString();
  const report: DigestReport = {
    schema: 1,
    generatedAt,
    since,
    reason,
    bin: deps.bin ?? DEFAULT_BIN,
    workDir: deps.workDir,
    ...(deps.boardDir ? { boardDir: deps.boardDir } : {}),
    entries,
  };
  const jsonPath = join(digestReportDir(deps.workDir), `${generatedAt.replace(/[:.]/g, '-')}.json`);
  const htmlPath = writeReport(report, jsonPath);
  try {
    channel(
      `operator digest: ${entries.length} decision${entries.length === 1 ? '' : 's'} settled without you; review and veto: file://${htmlPath}`,
    );
  } catch (err) {
    rmSync(jsonPath, { force: true });
    rmSync(htmlPath, { force: true });
    throw err;
  }
  const record: DigestDeliveryRecord = {
    schema: 1,
    deliveredAt: generatedAt,
    entries: entries.length,
    report: htmlPath,
    channel: channelName,
  };
  mkdirSync(digestStateDir(deps.workDir), { recursive: true });
  writeFileSync(
    join(digestStateDir(deps.workDir), 'last-delivery.json'),
    JSON.stringify(record, null, 2) + '\n',
  );
  writeDigestMark(deps.workDir, generatedAt);
  return record;
}

// ── Review (reverse / OK) ────────────────────────────────────────────────────

/** Runs one pipeline-cli bin; `bin` is a file name under the report's bin directory. */
export type CliRunner = (
  bin: string,
  args: string[],
) => { status: number | null; stdout: string; stderr: string };

export function defaultCliRunner(binDir: string, cwd: string): CliRunner {
  return (bin, args) => {
    const r = spawnSync(process.execPath, [join(binDir, bin), ...args], {
      cwd,
      encoding: 'utf8',
    });
    return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  };
}

export interface ReviewOpts {
  reportJson: string;
  entryId: string;
  action: 'reverse' | 'ok';
  optionId?: string;
  run?: CliRunner;
  /** Overrides the report's dispatch board directory (tests). */
  boardDir?: string;
  now?: Date;
}

function tail(s: string): string {
  return s.trim().split('\n').slice(-3).join(' ').slice(0, 300);
}

/**
 * Reviews one entry and re-renders the report. A reverse of a decision entry answers the decision
 * with another option and confirms it with `show`; a reverse of an already-decided denial leaves the
 * matched decision untouched, queues a message to the session for the dispatch module and labels the gate log `veto:not-duplicate`.
 * The entry is `vetoed` only when every step succeeded, else `veto-failed` with the failed step.
 */
export function reviewDigestEntry(opts: ReviewOpts): DigestEntry {
  const report = JSON.parse(readFileSync(opts.reportJson, 'utf8')) as DigestReport;
  const entry = report.entries.find((e) => e.id === opts.entryId);
  if (!entry) throw new Error(`no entry ${opts.entryId} in ${opts.reportJson}`);
  const now = opts.now ?? clockNow();
  const run = opts.run ?? defaultCliRunner(dirname(report.bin), report.workDir);
  if (opts.action === 'ok') {
    entry.status = 'reviewed';
    entry.reviewedAt = now.toISOString();
  } else if (entry.kind === 'already-decided') {
    const boardDir = opts.boardDir ?? report.boardDir ?? join(report.workDir, DEFAULT_BOARD_DIR);
    entry.steps = vetoDuplicate(entry, report.workDir, boardDir, now);
    entry.status = entry.steps.every((s) => s.ok) ? 'vetoed' : 'veto-failed';
  } else {
    entry.steps = reverseDecision(entry, report.workDir, run, opts.optionId);
    entry.status = entry.steps.every((s) => s.ok) ? 'vetoed' : 'veto-failed';
  }
  if (entry.status !== 'veto-failed') entry.reviewedAt = now.toISOString();
  writeReport(report, opts.reportJson);
  return entry;
}

function reverseDecision(
  entry: DigestEntry,
  workDir: string,
  run: CliRunner,
  optionId: string | undefined,
): DigestStep[] {
  const option = optionId ?? entry.alternatives[0];
  if (!option || !entry.alternatives.includes(option)) {
    return [
      {
        step: 'answer',
        ok: false,
        detail: `option ${option ?? '(none)'} is not another option of ${entry.decisionId} (${entry.alternatives.join(', ') || 'no alternatives'})`,
      },
    ];
  }
  const answer = run('cli-decisions.mjs', [
    '--work-dir',
    workDir,
    'answer',
    entry.decisionId,
    option,
    '--by',
    'operator',
    '--rationale',
    'operator veto',
  ]);
  const steps: DigestStep[] = [
    {
      step: `answer ${entry.decisionId} ${option}`,
      ok: answer.status === 0,
      detail: answer.status === 0 ? '' : tail(answer.stderr || answer.stdout),
    },
  ];
  if (answer.status !== 0) return steps;
  const show = run('cli-decisions.mjs', [
    '--work-dir',
    workDir,
    'show',
    entry.decisionId,
    '--format',
    'json',
  ]);
  let answeredNow: string | undefined;
  try {
    const doc = JSON.parse(show.stdout) as {
      decision?: { status?: { answeredOptionId?: string } };
    };
    answeredNow = doc.decision?.status?.answeredOptionId;
  } catch {
    answeredNow = undefined;
  }
  steps.push({
    step: `show ${entry.decisionId}`,
    ok: show.status === 0 && answeredNow === option,
    detail:
      answeredNow === option
        ? `answered ${option}`
        : `expected ${option}, show reports ${answeredNow ?? 'nothing'}`,
  });
  return steps;
}

/**
 * `cli-hierarchy send` delivers nothing since AISDLC-1464, so the message is queued on the dispatch
 * board; the dispatch hooks module sends it through `$.session.send` on its next tick. Queueing fails
 * (and the entry is veto-failed) when the session is not in the roster.
 */
function vetoDuplicate(
  entry: DigestEntry,
  workDir: string,
  boardDir: string,
  now: Date,
): DigestStep[] {
  const text = `operator veto: ${entry.decisionId} does not answer "${entry.question.replace(/[\r\n]+/g, ' ')}"; ask the operator`;
  const steps: DigestStep[] = [];
  try {
    const id = writeMessageRequest(boardDir, entry.session, text, now);
    steps.push({
      step: `message ${entry.session}`,
      ok: true,
      detail: `queued ${id}; the dispatch module delivers it on its next tick`,
    });
  } catch (err) {
    steps.push({
      step: `message ${entry.session}`,
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
  try {
    const file = join(gateLogDir(workDir), `log-${now.toISOString().slice(0, 10)}.jsonl`);
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(
      file,
      JSON.stringify({
        ts: now.toISOString(),
        questionId: entry.id.replace(/^q:/, ''),
        check: 'already-decided',
        outcome: 'operator-veto',
        label: 'veto:not-duplicate',
        basis: entry.decisionId,
      }) + '\n',
    );
    steps.push({ step: 'label veto:not-duplicate', ok: true, detail: '' });
  } catch (err) {
    steps.push({
      step: 'label veto:not-duplicate',
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
  return steps;
}

// ── Orientation ──────────────────────────────────────────────────────────────

/** `N delivered, none reviewed` when delivered entries wait for review, else null. */
export function digestReviewLine(projectRoot: string): string | null {
  const dir = digestReportDir(projectRoot);
  if (!existsSync(dir)) return null;
  let pending = 0;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const r = JSON.parse(readFileSync(join(dir, f), 'utf8')) as DigestReport;
      pending += (r.entries ?? []).filter((e) => e.status === 'pending').length;
    } catch {
      /* an unreadable report is skipped */
    }
  }
  return pending > 0 ? `${pending} delivered, none reviewed` : null;
}
