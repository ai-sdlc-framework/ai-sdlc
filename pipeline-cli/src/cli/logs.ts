/**
 * `cli-logs` (RFC-0071, AISDLC-1695): one timeline of a task run. Read only.
 *
 *   cli-logs --task <id> | --trace <id> | --component <c>
 *            [--since 2h] [--level warn] [--json] [--all-projects] [--board-dir <dir>]
 *
 * @module cli/logs
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { gitEnv, repoIdFor } from '@ai-sdlc/reference/log';

import { now as clockNow } from '../clock.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board-dir.js';
import {
  COMPONENTS,
  LEVEL_RANK,
  formatRecord,
  loadSources,
  selectTimeline,
  type Selector,
  type TimelineComponent,
  type TimelineLevel,
} from '../telemetry/timeline.js';

export const USAGE = `usage: cli-logs --task <id> | --trace <id> | --component <c>
  [--since 2h | <ISO time>] [--level debug|info|warn|error|fatal] [--json] [--all-projects] [--board-dir <dir>]
components: ${COMPONENTS.join(', ')}`;

export interface LogsDeps {
  cwd?: string;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

interface Args {
  selector: Selector;
  sinceMs?: number;
  minLevel?: TimelineLevel;
  json: boolean;
  allProjects: boolean;
  boardDir?: string;
}

const UNIT_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** `2h` before `now`, or an ISO time. */
export function parseSince(raw: string, now: Date): number | undefined {
  const m = /^(\d+)([smhd])$/.exec(raw);
  if (m) return now.getTime() - Number(m[1]) * UNIT_MS[m[2]!]!;
  const t = /^\d{4}-\d{2}-\d{2}/.test(raw) ? Date.parse(raw) : Number.NaN;
  return Number.isFinite(t) ? t : undefined;
}

/** The parsed command line, or the reason it is not one. */
export function parseArgs(argv: readonly string[], now: Date): Args | string {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i]!.split(/=(.*)/s, 2) as [string, string | undefined];
    if (name === '--json' || name === '--all-projects') {
      flags.add(name);
    } else if (
      ['--task', '--trace', '--component', '--since', '--level', '--board-dir'].includes(name)
    ) {
      const value = inline ?? argv[++i];
      if (value === undefined || value.startsWith('--')) return `${name} needs a value`;
      values.set(name, value);
    } else {
      return `unknown argument: ${name}`;
    }
  }
  const chosen = ['--task', '--trace', '--component'].filter((f) => values.has(f));
  if (chosen.length !== 1) return 'give exactly one of --task, --trace, --component';

  let selector: Selector;
  if (chosen[0] === '--task') selector = { task: values.get('--task')! };
  else if (chosen[0] === '--trace') selector = { trace: values.get('--trace')! };
  else {
    const component = values.get('--component') as TimelineComponent;
    if (!COMPONENTS.includes(component)) return `unknown component: ${component}`;
    selector = { component };
  }

  const args: Args = {
    selector,
    json: flags.has('--json'),
    allProjects: flags.has('--all-projects'),
  };
  const since = values.get('--since');
  if (since !== undefined) {
    const ms = parseSince(since, now);
    if (ms === undefined) return `--since takes 30m, 2h, 7d or an ISO time, not ${since}`;
    args.sinceMs = ms;
  }
  const level = values.get('--level');
  if (level !== undefined) {
    if (!Object.hasOwn(LEVEL_RANK, level)) return `unknown level: ${level}`;
    args.minLevel = level as TimelineLevel;
  }
  const boardDir = values.get('--board-dir');
  if (boardDir !== undefined) args.boardDir = boardDir;
  return args;
}

/** The main checkout of `cwd` (where the board lives, also from a worktree), else `cwd`. */
export function mainCheckout(cwd: string): string {
  try {
    const common = execFileSync(
      'git',
      ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: gitEnv(process.env) },
    ).trim();
    return path.basename(common) === '.git' ? path.dirname(common) : cwd;
  } catch {
    return cwd;
  }
}

export function runLogs(argv: readonly string[], deps: LogsDeps = {}): number {
  const out = deps.out ?? ((l: string) => process.stdout.write(`${l}\n`));
  const err = deps.err ?? ((l: string) => process.stderr.write(`${l}\n`));
  if (argv.includes('--help') || argv.includes('-h')) {
    out(USAGE);
    return 0;
  }
  const args = parseArgs(argv, (deps.now ?? clockNow)());
  if (typeof args === 'string') {
    err(`cli-logs: ${args}\n${USAGE}`);
    return 2;
  }

  const env = deps.env ?? process.env;
  const cwd = deps.cwd ?? process.cwd();
  const root = mainCheckout(cwd);
  const boardDir = args.boardDir
    ? path.resolve(cwd, args.boardDir)
    : path.join(root, DEFAULT_BOARD_DIR);
  const sources = loadSources(args.selector, {
    env,
    boardDir,
    artifactsDirs: [
      env.ARTIFACTS_DIR ?? path.join(root, 'artifacts'),
      path.join(root, '.ai-sdlc', 'artifacts'),
    ],
    ...(args.sinceMs === undefined ? {} : { sinceMs: args.sinceMs }),
  });
  const projectId = repoIdFor(root);
  const timeline = selectTimeline(sources, args.selector, {
    ...(projectId ? { projectId } : {}),
    allProjects: args.allProjects,
    ...(args.sinceMs === undefined ? {} : { sinceMs: args.sinceMs }),
    ...(args.minLevel ? { minLevel: args.minLevel } : {}),
  });

  const { missing, malformed, partial } = timeline.skipped;
  const notes = [
    `${timeline.records.length} record(s) shown`,
    `${timeline.noProject} record(s) left out because they name no project` +
      (timeline.noProject > 0 ? ' (--all-projects shows them)' : ''),
    `skipped: ${missing.length} source(s) with no file` +
      (missing.length > 0 ? ` (${missing.join(', ')})` : '') +
      `, ${malformed} malformed line(s), ${partial} half-written last line(s)`,
    ...('component' in args.selector && args.selector.component.startsWith('desktop')
      ? ['desktop log lines carry no task or trace id and name no project']
      : []),
    ...(!projectId && !args.allProjects
      ? ['this folder has no repository identity, so no machine-wide record can match it']
      : []),
  ];

  if (args.json) {
    out(
      JSON.stringify({
        records: timeline.records,
        noProject: timeline.noProject,
        skipped: timeline.skipped,
        notes,
      }),
    );
    return 0;
  }
  for (const r of timeline.records) out(formatRecord(r, args.allProjects));
  for (const n of notes) out(`# ${n}`);
  return 0;
}
