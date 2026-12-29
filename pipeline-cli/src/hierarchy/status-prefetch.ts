/**
 * AISDLC-1838: the tmux reads and the build hash of one `status` run, started together. One after
 * another they cost the sum of their times; together they cost the slowest.
 */

import { buildIdOfAsync } from './code-build.js';
import { readRosterChecked } from './roster.js';
import {
  hasSession,
  listWindows,
  paneInfo,
  paneStartCommand,
  paneTail,
  sessionAttached,
  sessionBoardTag,
} from './tmux.js';
import type { AsyncCommandRunner, CommandResult, CommandRunner, HierarchyDeps } from './types.js';

const keyOf = (file: string, args: readonly string[]): string => [file, ...args].join('\0');

/**
 * The dependencies of one `status` run: the reads the roster calls for are made at once through
 * `concurrent` and answered from those results (every other command goes to `deps.run`), and the
 * build id is already computed.
 */
export async function prefetchStatusReads(
  deps: HierarchyDeps,
  concurrent: AsyncCommandRunner,
  buildId: () => Promise<string | undefined> = buildIdOfAsync,
): Promise<HierarchyDeps> {
  const wanted = new Map<string, Parameters<CommandRunner>>();
  // The tmux wrappers themselves name the commands, so the argv cannot drift from theirs.
  const record: CommandRunner = (file, args, options) => {
    wanted.set(keyOf(file, args), [file, args, options]);
    return { status: 0, stdout: '', stderr: '' };
  };
  for (const e of readRosterChecked(deps.boardDir).roster.sessions) {
    listWindows(record, e.tmuxSession);
    sessionAttached(record, e.tmuxSession);
    paneStartCommand(record, e.tmuxSession, e.tmuxWindow);
    if (e.role === 'executor') paneTail(record, e.tmuxSession, e.tmuxWindow);
    if (e.taskId !== undefined) {
      hasSession(record, e.tmuxSession);
      sessionBoardTag(record, e.tmuxSession);
    }
    // The pane pid: for the node version of an entry that records none, and to heal a stale pane id.
    if (e.nodeVersion === undefined || e.taskId !== undefined) {
      paneInfo(record, e.tmuxSession, e.tmuxWindow);
    }
  }
  const [build, results] = await Promise.all([
    deps.buildId ? undefined : buildId(),
    Promise.all([...wanted].map(async ([key, call]) => [key, await concurrent(...call)] as const)),
  ]);
  const answers = new Map<string, CommandResult>(results);
  return {
    ...deps,
    run: (file, args, options) => answers.get(keyOf(file, args)) ?? deps.run(file, args, options),
    buildId: deps.buildId ?? (() => build),
  };
}
