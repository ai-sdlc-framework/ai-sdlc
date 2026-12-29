/**
 * `cli-runs` (RFC-0072, AISDLC-1901). Read only.
 *
 *   cli-runs check [--since 7d] [--board-dir <dir>] [--json]
 *
 * @module cli/runs
 */

import path from 'node:path';

import { now as clockNow } from '../clock.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board-dir.js';
import { checkRuns, type RunCheck } from '../runs/check.js';
import { mainCheckout, parseSince } from './logs.js';

export const USAGE = 'usage: cli-runs check [--since 7d | <ISO time>] [--board-dir <dir>] [--json]';

export interface RunsDeps {
  cwd?: string;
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

export function runRuns(argv: readonly string[], deps: RunsDeps = {}): number {
  const out = deps.out ?? ((l: string) => process.stdout.write(`${l}\n`));
  const err = deps.err ?? ((l: string) => process.stderr.write(`${l}\n`));
  const env = deps.env ?? process.env;
  const cwd = deps.cwd ?? process.cwd();
  const now = (deps.now ?? clockNow)();

  const [command, ...rest] = argv;
  const values = new Map<string, string>();
  let json = false;
  let problem = command === 'check' ? undefined : `unknown command: ${command ?? '(none)'}`;
  for (let i = 0; i < rest.length && !problem; i++) {
    const name = rest[i]!;
    if (name === '--json') json = true;
    else if (name === '--since' || name === '--board-dir') {
      const value = rest[++i];
      if (value === undefined) problem = `${name} needs a value`;
      else values.set(name, value);
    } else problem = `unknown argument: ${name}`;
  }
  const since = values.get('--since') ?? '7d';
  const sinceMs = parseSince(since, now);
  if (!problem && sinceMs === undefined) problem = `bad --since: ${since}`;
  if (problem) {
    err(`[cli-runs] ${problem}\n${USAGE}`);
    return 1;
  }

  const projectRoot = mainCheckout(cwd);
  const boardArg = values.get('--board-dir') ?? env.AI_SDLC_DISPATCH_BOARD_DIR;
  const boardDir = boardArg
    ? path.resolve(cwd, boardArg)
    : path.join(projectRoot, DEFAULT_BOARD_DIR);
  const result = checkRuns({ boardDir, projectRoot, sinceMs: sinceMs! });
  for (const line of json ? [JSON.stringify(result)] : format(result)) out(line);
  return 0;
}
