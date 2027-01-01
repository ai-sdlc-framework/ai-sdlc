/**
 * Hand-off: tell the dispatch session a brief is ready.
 *
 * The message goes to the dispatch session's roster entry only, and only after
 * the entry passes the same validation `down` applies: a tmux session from the fixed
 * set of hierarchy names (or a window of the legacy `ai-sdlc-hierarchy` session), a
 * valid window name, the `@ai-sdlc-hierarchy` ownership marker that `up` sets (not
 * checked for legacy entries, which predate it), and a pane id that tmux confirms still
 * belongs to that window. Nothing is ever typed into any other tmux target.
 */

import path from 'node:path';

import { unsafeEntryReason } from './roster.js';
import { listWindows, ownershipRefusal, resolveSendTarget, tmuxTimeoutMs } from './tmux.js';
import type { CommandRunner, RosterEntry } from './types.js';

/** Delivers one line to a roster session. Injected in tests. */
export type BriefSender = (entry: RosterEntry, message: string) => void;

/** The one-line message that names the brief. `paths` sets the path rules (injected in tests). */
export function briefMessage(
  briefFile: string,
  cwd: string,
  paths: typeof path.posix = path,
): string {
  const rel = paths.relative(cwd, briefFile);
  // Only the platform's separator becomes "/": on POSIX a backslash is part of a name.
  const shown =
    rel && !rel.startsWith('..') && !paths.isAbsolute(rel)
      ? rel.split(paths.sep).join('/')
      : briefFile;
  // The text is typed into a terminal: only plain path characters, never a sanitised guess.
  if (!/^[A-Za-z0-9._/-]+$/.test(shown)) {
    throw new Error(
      `refusing to announce '${briefFile.replace(/[^\x20-\x7e]/g, '?')}': ` +
        'the path has characters other than letters, digits, ".", "_", "/" and "-"; move or rename the brief',
    );
  }
  return `A dispatch brief is ready: ${shown}. Read it and ingest it.`;
}

/** Matches {@link briefMessage}; the harness tags it as human because it is typed into the pane. */
export const BRIEF_MESSAGE_PATTERN = /A dispatch brief is ready: .*?\. Read it and ingest it\./g;

/** Pause between the typed text and Enter so Claude Code does not treat the burst as one paste (AISDLC-1099). */
export const SUBMIT_DELAY_MS = 400;

/** Block the thread for `ms` (the sender is synchronous). */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Sender that types the message into the entry's tmux pane with `send-keys`.
 * @throws when the entry is not safe to target or its window is not open.
 */
export function createTmuxBriefSender(run: CommandRunner): BriefSender {
  return (entry, message) => {
    const reason = unsafeEntryReason(entry);
    if (reason) throw new Error(`refusing to message '${entry.name}': it ${reason}`);
    if (!listWindows(run, entry.tmuxSession).includes(entry.tmuxWindow)) {
      throw new Error(`the window for '${entry.name}' is not open; start it with cli-hierarchy up`);
    }
    const refusal = ownershipRefusal(run, entry);
    if (refusal) throw new Error(`refusing to message '${entry.name}': ${refusal}`);
    let target: string;
    try {
      target = resolveSendTarget(run, entry.tmuxSession, entry.tmuxWindow, entry.paneId);
    } catch (err) {
      throw new Error(`refusing to message '${entry.name}': ${(err as Error).message}`, {
        cause: err,
      });
    }
    const typed = run('tmux', ['send-keys', '-t', target, '-l', '--', message], {
      timeoutMs: tmuxTimeoutMs(),
    });
    if (typed.status !== 0) throw new Error(`could not type into '${entry.name}': ${typed.stderr}`);
    pause(SUBMIT_DELAY_MS);
    const sent = run('tmux', ['send-keys', '-t', target, 'Enter'], { timeoutMs: tmuxTimeoutMs() });
    if (sent.status !== 0) throw new Error(`could not submit to '${entry.name}': ${sent.stderr}`);
  };
}

/**
 * Send exactly one message to the dispatch session.
 * @throws when the roster has no dispatch session.
 */
export function notifyDispatch(
  dispatch: RosterEntry | undefined,
  briefFile: string,
  cwd: string,
  send: BriefSender,
): string {
  if (!dispatch) {
    throw new Error('no dispatch session in the roster; start one with cli-hierarchy up');
  }
  const message = briefMessage(briefFile, cwd);
  send(dispatch, message);
  return message;
}
