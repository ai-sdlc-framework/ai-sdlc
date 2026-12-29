/**
 * Thin tmux wrappers. Every call goes through the injected command runner;
 * arguments are argv entries, never shell-interpolated.
 */

import process from 'node:process';

import { isLegacyLayoutEntry } from './roster.js';
import type { CommandResult, CommandRunner, RosterEntry } from './types.js';

/** Default time allowed for one tmux call (AISDLC-1255). */
export const DEFAULT_TMUX_TIMEOUT_MS = 5000;

/** The per-call tmux timeout: `AI_SDLC_TMUX_TIMEOUT_MS` when a positive number, else 5 s. */
export function tmuxTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env['AI_SDLC_TMUX_TIMEOUT_MS']);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_TMUX_TIMEOUT_MS;
}

/**
 * Run one tmux call bounded by a timeout, so a dead pane or a blocked server can never hang
 * the tick (AISDLC-1255). A timed-out call returns a non-zero status with `timedOut: true`.
 */
export function tmuxRun(
  run: CommandRunner,
  args: readonly string[],
  options: { cwd?: string } = {},
): CommandResult {
  return run('tmux', args, { ...options, timeoutMs: tmuxTimeoutMs() });
}

/** True when the tmux session exists. */
export function hasSession(run: CommandRunner, session: string): boolean {
  return tmuxRun(run, ['has-session', '-t', `=${session}`]).status === 0;
}

/** Close a whole session (AISDLC-1117: orphan reclaim, and the tail of an ephemeral executor's down). */
export function killSession(run: CommandRunner, session: string): CommandResult {
  return tmuxRun(run, ['kill-session', '-t', `=${session}`]);
}

/** Names of every tmux session; empty when tmux has none or cannot be read. */
export function listSessionNames(run: CommandRunner): string[] {
  const r = tmuxRun(run, ['list-sessions', '-F', '#{session_name}']);
  if (r.status !== 0) return [];
  return r.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

/** Window names in the session; `timedOut` when tmux did not answer, which says nothing about them. */
export function readWindows(
  run: CommandRunner,
  session: string,
): { windows: string[]; timedOut: boolean } {
  const r = tmuxRun(run, ['list-windows', '-t', `=${session}`, '-F', '#{window_name}']);
  if (r.status !== 0) return { windows: [], timedOut: r.timedOut === true };
  const windows = r.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  return { windows, timedOut: false };
}

/** Window names in the session; empty when the session does not exist. */
export function listWindows(run: CommandRunner, session: string): string[] {
  return readWindows(run, session).windows;
}

/** True when the session exists and has a window of that name. */
export function windowLive(run: CommandRunner, session: string, window: string): boolean {
  return hasSession(run, session) && listWindows(run, session).includes(window);
}

/**
 * Start `command` in its own detached session. Session name and window name are
 * both `name`: every agent gets a session of its own so two terminals can show
 * two agents (clients attached to one shared session follow the same window).
 */
export function startSession(
  run: CommandRunner,
  name: string,
  command: string,
  cwd: string,
): CommandResult {
  return tmuxRun(run, ['new-session', '-d', '-s', name, '-n', name, '-c', cwd, command], { cwd });
}

/** Session environment entry naming the board that spawned a session (AISDLC-1252). */
export const BOARD_TAG = 'AI_SDLC_BOARD_DIR';

/** Tag a session with the absolute dir of the board that spawned it (session environment, not process env). */
export function tagSessionBoard(run: CommandRunner, name: string, boardDir: string): CommandResult {
  return tmuxRun(run, ['set-environment', '-t', `=${name}`, BOARD_TAG, boardDir]);
}

/** The board tag of a session; undefined when absent or when tmux fails (a failure never counts as own). */
export function sessionBoardTag(run: CommandRunner, name: string): string | undefined {
  const r = tmuxRun(run, ['show-environment', '-t', `=${name}`, BOARD_TAG]);
  if (r.status !== 0) return undefined;
  const line = r.stdout.trim();
  const prefix = `${BOARD_TAG}=`;
  if (!line.startsWith(prefix)) return undefined;
  return line.slice(prefix.length) || undefined;
}

/**
 * Label one session so a terminal attached to it is recognisable: the terminal
 * title and the status line carry the agent name. Every option is scoped to the
 * session with `-t`; no global or server option is ever set.
 * @returns the first failing result, or the last successful one.
 */
export function setSessionTitles(run: CommandRunner, name: string): CommandResult {
  // `=name:` (trailing colon) names the session; a bare `=name` is looked up as a window
  // name in the current session first, and the old layout's windows carry agent names.
  const target = `=${name}:`;
  const options: string[][] = [
    ['set-titles', 'on'],
    ['set-titles-string', name],
    ['status-left', `[${name}] `],
  ];
  let last: CommandResult = { status: 0, stdout: '', stderr: '' };
  for (const [key, value] of options) {
    last = tmuxRun(run, ['set-option', '-t', target, key as string, value as string]);
    if (last.status !== 0) return last;
  }
  return last;
}

/** True when at least one tmux client is attached to the session; false on any failure. */
export function sessionAttached(run: CommandRunner, session: string): boolean {
  const r = tmuxRun(run, ['display-message', '-p', '-t', `=${session}`, '#{session_attached}']);
  if (r.status !== 0) return false;
  const n = Number.parseInt(r.stdout.trim(), 10);
  return Number.isFinite(n) && n > 0;
}

/** Pane id and pane pid of a window; empty values when they cannot be read. */
export function paneInfo(
  run: CommandRunner,
  session: string,
  window: string,
): { paneId: string; panePid: number } {
  const r = tmuxRun(run, [
    'display-message',
    '-p',
    '-t',
    `=${session}:${window}`,
    '#{pane_id} #{pane_pid}',
  ]);
  if (r.status !== 0) return { paneId: '', panePid: 0 };
  const [paneId = '', pid = ''] = r.stdout.trim().split(/\s+/);
  const panePid = Number.parseInt(pid, 10);
  return { paneId, panePid: Number.isFinite(panePid) ? panePid : 0 };
}

/** The command a window's pane was started with (`#{pane_start_command}`); '' when unreadable. */
export function paneStartCommand(run: CommandRunner, session: string, window: string): string {
  const r = tmuxRun(run, [
    'display-message',
    '-p',
    '-t',
    `=${session}:${window}`,
    '#{pane_start_command}',
  ]);
  return r.status === 0 ? r.stdout.trim() : '';
}

/** Ask the session in a pane to exit gracefully. */
export function sendExit(run: CommandRunner, target: string): CommandResult {
  return tmuxRun(run, ['send-keys', '-t', target, '/exit', 'Enter']);
}

/**
 * AISDLC-1225: the host answers `/exit` with a "Background work is running" dialog while a background agent
 * lives, and a bare `/exit` would sit there forever. When the pane shows it, choose option 1 ("Exit and stop
 * tasks"). Returns true when the choice was sent.
 */
export function confirmExitDialog(run: CommandRunner, target: string): boolean {
  const r = tmuxRun(run, ['capture-pane', '-p', '-t', target]);
  if (r.status !== 0 || !/Background work is running/i.test(r.stdout)) return false;
  return tmuxRun(run, ['send-keys', '-t', target, '1', 'Enter']).status === 0;
}

/** Close one pane by its id; pane ids are never reused within a tmux server's lifetime. */
export function killPane(run: CommandRunner, paneId: string): CommandResult {
  return tmuxRun(run, ['kill-pane', '-t', paneId]);
}

/** Close a window. */
export function killWindow(run: CommandRunner, session: string, window: string): CommandResult {
  return tmuxRun(run, ['kill-window', '-t', `=${session}:${window}`]);
}

/**
 * Target for keys sent to a roster entry. The recorded pane id is used only when
 * tmux confirms it still belongs to the roster window. When it does not (or tmux
 * cannot confirm it) nothing is sent: a stale or recycled pane id never falls back
 * to targeting the window by name.
 * @throws when a recorded pane id cannot be confirmed.
 */
export function resolveSendTarget(
  run: CommandRunner,
  session: string,
  window: string,
  paneId: string,
): string {
  const windowTarget = `=${session}:${window}`;
  if (!paneId) return windowTarget;
  const r = tmuxRun(run, ['display-message', '-p', '-t', windowTarget, '#{pane_id}']);
  if (r.status === 0 && r.stdout.trim() === paneId) return paneId;
  throw new Error(
    `the recorded pane ${paneId} does not belong to window '${window}' of tmux session '${session}' any more (the roster entry is stale); refusing to send keys to it or close it`,
  );
}

/**
 * Session-scoped tmux user option that `up` sets on every session it creates. `down` and
 * `brief --notify` act on a session only when it carries it, so a personal session that
 * happens to share an agent's name is never typed into or closed.
 */
export const OWNER_OPTION = '@ai-sdlc-hierarchy';

/** Mark a session as started by `cli-hierarchy up` (session-scoped, never `-g`). */
export function markSessionOwned(run: CommandRunner, name: string): CommandResult {
  return tmuxRun(run, ['set-option', '-t', `=${name}:`, OWNER_OPTION, '1']);
}

/** True when the session carries the ownership marker. */
export function sessionOwned(run: CommandRunner, session: string): boolean {
  const r = tmuxRun(run, ['show-options', '-v', '-t', `=${session}:`, OWNER_OPTION]);
  return r.status === 0 && r.stdout.trim() === '1';
}

/**
 * Why the tool must not send keys to or close this entry's tmux session, or undefined
 * when it may. Entries of the old layout (windows of the shared `ai-sdlc-hierarchy`
 * session) predate the marker and carry no ownership check.
 */
export function ownershipRefusal(run: CommandRunner, entry: RosterEntry): string | undefined {
  if (isLegacyLayoutEntry(entry)) return undefined;
  if (sessionOwned(run, entry.tmuxSession)) return undefined;
  return `tmux session '${entry.tmuxSession}' (roster entry '${entry.name}') does not carry the ${OWNER_OPTION} marker, so cli-hierarchy did not start it; refusing to send keys to it or close it. Mark a session by hand only if cli-hierarchy created it; marking a personal session lets down and brief --notify type into it and close it: tmux set-option -t =${entry.tmuxSession}: ${OWNER_OPTION} 1`;
}

/** Last lines of a window's visible output; empty when it cannot be read (AISDLC-948). */
export function paneTail(
  run: CommandRunner,
  session: string,
  window: string,
  lines?: number,
): string {
  return paneScreenAt(run, `${session}:${window}`, lines);
}

/** The last lines of the pane named by a tmux target (a pane id from `resolveSendTarget`, or a window). */
export function paneScreenAt(run: CommandRunner, target: string, lines = 30): string {
  const r = tmuxRun(run, ['capture-pane', '-p', '-t', target, '-S', `-${lines}`]);
  return r.status === 0 ? r.stdout : '';
}

/**
 * True when a captured pane tail shows a Claude Code permission dialog (AISDLC-1549): a numbered
 * choice list whose selected first option is `Yes`, with a `No` option or an `Esc to cancel` hint.
 * Its `❯ 1. Yes` line must not be read as an idle input prompt.
 */
export function paneShowsPermissionDialog(tail: string): boolean {
  const lines = tail
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .slice(-14);
  const yes = lines.some((l) => /^[│|]?\s*[❯>]\s*1\.\s+Yes\b/u.test(l));
  const no = lines.some(
    (l) => /^[│|]?\s*(?:[❯>]\s*)?\d\.\s+No\b/u.test(l) || /esc to cancel/i.test(l),
  );
  return yes && no;
}

/**
 * True when a captured pane tail shows an idle input prompt: a prompt line is visible and no
 * "esc to interrupt" status says a turn is running.
 */
export function paneShowsPrompt(tail: string): boolean {
  if (paneShowsPermissionDialog(tail)) return false;
  const lines = tail
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (lines.some((l) => /esc to interrupt/i.test(l))) return false;
  return lines.slice(-8).some((l) => /^[│|]?\s*[❯>](\s|$)/u.test(l));
}

/** True when the window's pane shows an idle input prompt right now. */
export function paneIsIdle(run: CommandRunner, session: string, window: string): boolean {
  return paneShowsPrompt(paneTail(run, session, window));
}
