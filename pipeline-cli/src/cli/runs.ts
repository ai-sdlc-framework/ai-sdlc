/**
 * `cli-runs` (RFC-0072, AISDLC-1901, AISDLC-1903, AISDLC-1907). Read only.
 *
 *   cli-runs list [--task <id>] [--since 7d] [--canary] [--json]
 *   cli-runs show <run> [--json]
 *   cli-runs transcript <run> [--agent <id>] [--page <next>] [--entry <id>] [--json]
 *   cli-runs check [--since 7d] [--json]
 *
 * @module cli/runs
 */

import path from 'node:path';

import { isTraceId, repoIdFor } from '@ai-sdlc/reference/log';

import { now as clockNow } from '../clock.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board-dir.js';
import { checkRuns, type RunCheck } from '../runs/check.js';
import type { RunLive } from '../runs/live.js';
import { describeRun, selectRuns } from '../runs/read.js';
import { resolveRunsDir } from '../runs/record.js';
import {
  clean,
  openToolCall,
  readTranscriptPage,
  REDACTION_NOTE,
  STATE_TEXT,
  type ToolCall,
  type TranscriptPage,
} from '../runs/transcript.js';
import {
  formatTotals,
  readRunTokens,
  sumTotals,
  TOKENS_NOT_RECORDED,
  type TokenTotals,
} from '../runs/tokens.js';
import { allRuns, inflightRunIds, runWindow, toRow, type RunRow } from '../runs/view.js';
import { mainCheckout, parseSince } from './logs.js';

export const USAGE = `usage: cli-runs list [--task <id>] [--since 7d | <ISO time>] [--canary]
       cli-runs show <run>
       cli-runs transcript <run> [--agent <id> | main] [--page <next>] [--entry <id>]
       cli-runs check [--since 7d | <ISO time>]
all: [--json] [--board-dir <dir>]`;

export interface RunsDeps {
  cwd?: string;
  /** Home folder that holds the harness's transcripts, for tests. */
  home?: string;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

function format(c: RunCheck): string[] {
  const share = c.finishedRuns
    ? `${Math.round((c.finishedWithTranscript / c.finishedRuns) * 100)}%`
    : 'n/a';
  return [
    c.recordedSince ? `runs recorded since ${c.recordedSince}` : 'no run recorded yet',
    `finished verdicts with no run: ${c.verdictsWithoutRun.length} of ${c.verdicts}`,
    ...c.verdictsWithoutRun.map((v) => `  ${v.taskId} ${v.completedAt}`),
    `runs with no session: ${c.runsWithoutSession.length} of ${c.runs}`,
    ...c.runsWithoutSession.map((r) => `  ${r.taskId} ${r.runId}`),
    `finished runs with a transcript: ${c.finishedWithTranscript} of ${c.finishedRuns} (${share})`,
  ];
}

const VALUES: Record<string, readonly string[]> = {
  list: ['--task', '--since'],
  show: [],
  transcript: ['--agent', '--page', '--entry'],
  check: ['--since'],
};

interface Args {
  command: string;
  runId?: string;
  values: Map<string, string>;
  json: boolean;
  canary: boolean;
}

/** The parsed command line, or the reason it is not one. */
function parseArgs(argv: readonly string[]): Args | string {
  const [command = '(none)', ...rest] = argv;
  if (!Object.hasOwn(VALUES, command)) return `unknown command: ${command}`;
  const args: Args = { command, values: new Map(), json: false, canary: false };
  const takesRun = command === 'show' || command === 'transcript';
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i]!;
    if (name === '--json') args.json = true;
    else if (name === '--canary' && command === 'list') args.canary = true;
    else if (name === '--board-dir' || VALUES[command]!.includes(name)) {
      const value = rest[++i];
      if (value === undefined) return `${name} needs a value`;
      args.values.set(name, value);
    } else if (takesRun && !name.startsWith('--') && args.runId === undefined) args.runId = name;
    else return `unknown argument: ${name}`;
  }
  if (takesRun && !isTraceId(args.runId)) return 'give a run id (32 hex characters), not a path';
  return args;
}

function formatRow(r: RunRow): string {
  return [
    r.taskId,
    `attempt ${r.attempt}`,
    r.runId,
    `${r.start} to ${r.end ?? '-'}`,
    r.outcome,
    `sessions ${r.sessions.join(',') || 'none'}`,
    `agents ${r.agents}`,
    r.transcript,
  ].join('  ');
}

function formatTokens(tokens: TokenTotals | typeof TOKENS_NOT_RECORDED): string {
  return `tokens ${typeof tokens === 'string' ? tokens : formatTotals(tokens)}`;
}

function formatLive(live: RunLive): string[] {
  const last = live.last;
  return [
    ...(last
      ? [
          `# ${REDACTION_NOTE}`,
          `last  ${last.time}  ${last.speaker}  ${last.agent}  ${last.text.replace(/\n/g, '\n    ')}`,
        ]
      : []),
    ...live.waiting.map((w) =>
      ['waiting', w.reason, w.detail, w.since && `since ${w.since}`].filter(Boolean).join('  '),
    ),
  ];
}

function formatPage(page: TranscriptPage, runId: string, agent?: string): string[] {
  // The cursor holds offsets for the filtered files only, so the filter has to go with it.
  const filter = agent ? ` --agent ${agent}` : '';
  return [
    `# ${REDACTION_NOTE}`,
    ...(page.state === 'ok' ? [] : [`# ${STATE_TEXT[page.state]}`]),
    ...page.notices.map((n) => `# ${n}`),
    ...page.entries.map(
      (e) =>
        `${e.time}  ${e.speaker}  ${e.agent}  ${e.text.replace(/\n/g, '\n    ')}` +
        (e.id ? `  [${e.id}]` : ''),
    ),
    ...(page.next ? [`# more: cli-runs transcript ${runId}${filter} --page ${page.next}`] : []),
  ];
}

function formatCall(call: ToolCall): string[] {
  return [
    `# ${REDACTION_NOTE}`,
    ...call.notices.map((n) => `# ${n}`),
    `${call.time}  ${call.agent}  ${call.tool}${call.isError ? '  (error)' : ''}`,
    'input:',
    clean(JSON.stringify(call.input, null, 2)),
    'output:',
    call.output ?? '(no result in the transcript)',
  ];
}

export async function runRuns(argv: readonly string[], deps: RunsDeps = {}): Promise<number> {
  const out = deps.out ?? ((l: string) => process.stdout.write(`${l}\n`));
  const err = deps.err ?? ((l: string) => process.stderr.write(`${l}\n`));
  const env = deps.env ?? process.env;
  const cwd = deps.cwd ?? process.cwd();
  const now = (deps.now ?? clockNow)();

  const args = parseArgs(argv);
  const parsed = typeof args === 'string' ? undefined : args;
  const since = parsed?.values.get('--since') ?? (parsed?.command === 'check' ? '7d' : undefined);
  const sinceMs = since === undefined ? -Infinity : parseSince(since, now);
  if (typeof args === 'string' || sinceMs === undefined) {
    err(`[cli-runs] ${typeof args === 'string' ? args : `bad --since: ${since}`}\n${USAGE}`);
    return 1;
  }

  const projectRoot = mainCheckout(cwd);
  const boardArg = args.values.get('--board-dir') ?? env.AI_SDLC_DISPATCH_BOARD_DIR;
  const boardDir = boardArg
    ? path.resolve(cwd, boardArg)
    : path.join(projectRoot, DEFAULT_BOARD_DIR);
  const print = (value: object, lines: () => string[]): void => {
    // JSON leaves C1 control characters as they are.
    for (const line of args.json ? [clean(JSON.stringify(value))] : lines()) out(line);
  };
  // Without a folder of its own the record is read from the process's environment, as before.
  const runsDir = env.AI_SDLC_RUNS_DIR ? resolveRunsDir(env) : undefined;

  if (args.command === 'check') {
    const result = checkRuns({ boardDir, projectRoot, sinceMs, runsDir });
    print(result, () => format(result));
    return 0;
  }

  const reader = { env, ...(deps.home ? { home: deps.home } : {}) };
  const runs = allRuns(runsDir);
  const usageDir =
    env.AI_SDLC_USAGE_DIR || (deps.home ? path.join(deps.home, '.ai-sdlc', 'usage') : undefined);

  if (args.command === 'list') {
    const { recordedSince, selected } = selectRuns(runs, repoIdFor(projectRoot), {
      task: args.values.get('--task'),
      canary: args.canary,
      sinceMs,
    });
    const inflight = inflightRunIds(boardDir);
    const tokens = await readRunTokens(
      selected.map(({ run }) => run),
      runs,
      usageDir,
    );
    const rows = selected.map(({ run, attempt }) => ({
      ...toRow(run, attempt, inflight, reader),
      tokens: tokens.get(run.runId)?.total ?? TOKENS_NOT_RECORDED,
    }));
    const task = args.values.get('--task');
    const recorded = [...tokens.values()].map((t) => t.total);
    const taskTokens =
      task === undefined || rows.length === 0
        ? undefined
        : {
            total: recorded.length ? sumTotals(recorded) : TOKENS_NOT_RECORDED,
            attempts: rows.length,
            attemptsNotRecorded: rows.length - recorded.length,
          };
    print(
      {
        ...(recordedSince ? { recordedSince } : {}),
        runs: rows,
        ...(taskTokens && { taskTokens }),
      },
      () => [
        recordedSince ? `runs recorded since ${recordedSince}` : 'no run recorded yet',
        ...rows.map((r) => `${formatRow(r)}  ${formatTokens(r.tokens)}`),
        ...(taskTokens
          ? [
              `all ${taskTokens.attempts} listed attempts  ${formatTokens(taskTokens.total)}` +
                (taskTokens.attemptsNotRecorded
                  ? `  (${taskTokens.attemptsNotRecorded} not recorded)`
                  : ''),
            ]
          : []),
      ],
    );
    return 0;
  }

  const run = runs.find((r) => r.runId === args.runId);
  if (!run) {
    err(`[cli-runs] no run ${args.runId} in the record`);
    return 1;
  }

  if (args.command === 'show') {
    const detail = describeRun(run, runs, inflightRunIds(boardDir), reader, {
      root: projectRoot,
      boardDir,
    });
    const tokens = (await readRunTokens([run], runs, usageDir)).get(run.runId);
    const shown = {
      ...detail,
      tokens: tokens?.total ?? TOKENS_NOT_RECORDED,
      tokensByAgentType: tokens?.byAgentType ?? {},
    };
    print(shown, () => [
      formatRow(detail),
      ...detail.agentList.map((a) => `  ${a.agentType}  ${a.agentId}`),
      formatTokens(shown.tokens),
      ...Object.entries(shown.tokensByAgentType).map(
        ([type, t]) => `  ${clean(type)}  ${formatTotals(t)}`,
      ),
      ...(detail.live ? formatLive(detail.live) : []),
    ]);
    return 0;
  }

  const options = { ...reader, window: runWindow(run, runs) };
  const entry = args.values.get('--entry');
  if (entry !== undefined) {
    const call = openToolCall(run, entry, options);
    if (!call) {
      err(`[cli-runs] no tool call ${clean(entry)} in this run`);
      return 1;
    }
    print({ note: REDACTION_NOTE, ...call }, () => formatCall(call));
    return 0;
  }
  const agent = args.values.get('--agent');
  const from = args.values.get('--page');
  const page = readTranscriptPage(run, {
    ...options,
    ...(agent ? { agent } : {}),
    ...(from ? { page: from } : {}),
  });
  print({ note: REDACTION_NOTE, ...page }, () => formatPage(page, run.runId, agent));
  return page.state === 'refused' ? 1 : 0;
}
