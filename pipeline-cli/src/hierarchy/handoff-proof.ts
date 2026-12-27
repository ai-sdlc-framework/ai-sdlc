/**
 * Handoff proof (AISDLC-1448): a planner or executor session is never cleared or restarted
 * until its handoff is written.
 *
 * There is one proof predicate, {@link handoffWrittenSince}. The hooks module (through
 * `cli-hierarchy handoff verify`) and the dispatch restart path both call it; neither keeps its
 * own notion of "written". It is true only when the session's handoff file holds exactly one
 * `## RESUME HERE` block, that block's hash differs from the one recorded when the rotation was
 * requested (the rotate-request marker), and the file was modified after the request.
 *
 * When the proof never arrives the system alerts instead of clearing: one line in
 * `<board-dir>/rotation.log`, one `session-rotation:<name>` escalation in the decision catalog
 * and a desktop notification.
 */

import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
} from 'node:fs';
import path from 'node:path';

import { now as clockNow } from '../clock.js';
import { collectVerdicts } from '../dispatch/board.js';

import {
  appendDecisionEvent,
  makeDecisionOpenedEvent,
  makeDecisionWithdrawnEvent,
  withEventLogLock,
} from '../decisions/event-log.js';
import { finishedAt } from './ephemeral-tick.js';
import { isClosedLifecycle, listDecisions } from '../decisions/projection.js';
import { nextDecisionIdDurable } from '../decisions/remote-persist.js';
import { persistBoardDecisionLog } from './decision-sync.js';
import {
  handoffMarkerProblems,
  handoffPath,
  newestPlannerHandoff,
  stripHandoffMarkers,
} from './handoff.js';
import { readRotateRequest, writeRotateRequest } from './rotate-request.js';
import { readRosterChecked, rosterPath } from './roster.js';
import type { HierarchyRole } from './types.js';

const PLANNER_HANDOFF_FILE = /^project_planner_handoff_[0-9_]+\.md$/;
const RESUME_HEADING_RE = /^## RESUME HERE\b/;

/** Every `## RESUME HERE` section outside the generated blocks, each up to the next `## ` heading. */
export function resumeBlocks(content: string): string[] {
  // AISDLC-1490: the same marker reader as `handoff write`; every generated block is excluded.
  const outside = stripHandoffMarkers(content).text;
  const blocks: string[] = [];
  let current: string[] | undefined;
  for (const line of outside.split('\n')) {
    if (/^## /.test(line)) {
      if (current) blocks.push(current.join('\n').trim());
      current = RESUME_HEADING_RE.test(line) ? [line] : undefined;
    } else if (current) current.push(line);
  }
  if (current) blocks.push(current.join('\n').trim());
  return blocks;
}

const hashBlock = (block: string): string => createHash('sha256').update(block).digest('hex');

/** Hash of the file's sole RESUME block; null when it holds none or more than one. */
export function resumeHash(content: string): string | null {
  const blocks = resumeBlocks(content);
  if (blocks.length !== 1) return null;
  return hashBlock(blocks[0] as string);
}

/** Hash of the file's last RESUME block (the one `rollArchive` keeps); null when it holds none. */
export function lastResumeHash(content: string): string | null {
  const blocks = resumeBlocks(content);
  const last = blocks[blocks.length - 1];
  return last === undefined ? null : hashBlock(last);
}

/** Where a session's handoff lives and how to read the clock. */
export interface ProofOptions {
  boardDir: string;
  now?: () => Date;
  /** Overrides the handoff file location (tests). */
  file?: string;
  /** AISDLC-1575: the planner's dated handoff path decided for the rotation (see `HandoffOptions.pin`). */
  pin?: string;
  /** AISDLC-1575: the session's reply to the handoff routine; a planner handoff path it names must be the rotation's. */
  reply?: string;
}

function fileOf(role: HierarchyRole, name: string, opts: ProofOptions): string {
  return handoffPath(
    {
      role,
      name,
      boardDir: opts.boardDir,
      ...(opts.file ? { file: opts.file } : {}),
      ...(opts.pin ? { pin: opts.pin } : {}),
    },
    (opts.now ?? clockNow)(),
  );
}

function readOrEmpty(file: string): string {
  try {
    return existsSync(file) ? readFileSync(file, 'utf-8') : '';
  } catch {
    return '';
  }
}

/**
 * The RESUME baseline a rotation request records: the block `writeHandoff` would carry into the
 * file without any model edit. That is the last block of the session's handoff file (on the next
 * write `rollArchive` keeps only the last one) or, when today's dated planner file does not exist
 * yet, the last block of the newest earlier planner handoff it inherits from. A baseline of null
 * therefore means no RESUME block exists anywhere a write could carry from, so any block found
 * later was written by the session.
 */
export function rotationBaseline(
  role: HierarchyRole,
  name: string,
  opts: ProofOptions,
): string | null {
  const file = fileOf(role, name, opts);
  const carried = existsSync(file)
    ? file
    : newestPlannerHandoff(file, {
        role,
        name,
        boardDir: opts.boardDir,
        ...(opts.file ? { file: opts.file } : {}),
        ...(opts.pin ? { pin: opts.pin } : {}),
      });
  return carried ? lastResumeHash(readOrEmpty(carried)) : null;
}

/**
 * Record a rotation request with its RESUME-block baseline and return its time. An existing
 * request whose baseline still matches the file is kept (dispatch and the module share one
 * request); a request already satisfied, or one without a baseline, is replaced.
 */
export function markRotation(
  role: HierarchyRole,
  name: string,
  opts: ProofOptions,
): { since: string; resumeHash: string | null; file: string } {
  const file = fileOf(role, name, opts);
  const current = rotationBaseline(role, name, opts);
  const existing = readRotateRequest(opts.boardDir, name);
  if (existing && existing.resumeHash !== undefined && existing.resumeHash === current) {
    return { since: existing.at, resumeHash: current, file: existing.file ?? file };
  }
  const now = (opts.now ?? clockNow)();
  writeRotateRequest(opts.boardDir, name, now, current, file);
  return { since: now.toISOString(), resumeHash: current, file };
}

/** The proof and, when it fails, why. */
export interface ProofResult {
  proven: boolean;
  reason: string;
  file: string;
  /** AISDLC-1490: extra generated blocks and unpaired markers, each with its line; the next `handoff write` repairs them. */
  markerProblems?: string[];
}

/** {@link handoffWrittenSince} with the reason a proof failed. */
export function checkHandoffProof(
  role: HierarchyRole,
  name: string,
  sinceIso: string,
  opts: ProofOptions,
): ProofResult {
  const request = readRotateRequest(opts.boardDir, name);
  // AISDLC-1575: one rotation has one handoff path, the one recorded when it was requested.
  const file = request?.file ?? fileOf(role, name, opts);
  const since = Date.parse(sinceIso);
  if (!Number.isFinite(since))
    return { proven: false, reason: `invalid since '${sinceIso}'`, file };
  if (!request || request.resumeHash === undefined) {
    return {
      proven: false,
      reason: 'no rotation request with a RESUME baseline is recorded',
      file,
    };
  }
  const stray = strayHandoff(role, file, request.resumeHash, since, opts);
  if (stray) return { proven: false, reason: stray, file };
  if (!existsSync(file)) return { proven: false, reason: 'the handoff file does not exist', file };
  const content = readOrEmpty(file);
  const problems = handoffMarkerProblems(content);
  const result = (proven: boolean, reason: string): ProofResult => ({
    proven,
    reason,
    file,
    ...(problems.length ? { markerProblems: problems } : {}),
  });
  const count = resumeBlocks(content).length;
  if (count !== 1) {
    return result(false, `the handoff holds ${count} RESUME HERE blocks, not one`);
  }
  if (resumeHash(content) === request.resumeHash) {
    return result(false, 'the RESUME HERE block is unchanged since the request');
  }
  if (statSync(file).mtimeMs <= since) {
    return result(false, `the handoff was not modified after ${sinceIso}`);
  }
  return result(true, 'a new RESUME HERE block was written after the request');
}

const PLANNER_FILE_IN_TEXT = /project_planner_handoff_[0-9_]+\.md/g;

/**
 * AISDLC-1575: why a planner rotation's proof is refused when the session worked in another handoff
 * file than the rotation's: its reply names one, or a different dated file got a new RESUME block
 * after the request. Names both paths; undefined when there is no such file.
 */
function strayHandoff(
  role: HierarchyRole,
  file: string,
  requestHash: string | null,
  since: number,
  opts: ProofOptions,
): string | undefined {
  if (role !== 'planner' || opts.file) return undefined;
  const named = (opts.reply?.match(PLANNER_FILE_IN_TEXT) ?? []).find(
    (n) => n !== path.basename(file),
  );
  if (named) {
    return `the reply names ${path.join(path.dirname(file), named)} but this rotation's handoff is ${file}`;
  }
  try {
    for (const n of readdirSync(path.dirname(file))) {
      const candidate = path.join(path.dirname(file), n);
      if (candidate === file || !PLANNER_HANDOFF_FILE.test(n)) continue;
      if (statSync(candidate).mtimeMs <= since) continue;
      const hash = lastResumeHash(readOrEmpty(candidate));
      if (hash !== null && hash !== requestHash) {
        return `the RESUME HERE block changed in ${candidate} after the request, but this rotation's handoff is ${file}`;
      }
    }
  } catch {
    /* an unreadable directory has no stray file */
  }
  return undefined;
}

/**
 * True only when the session's handoff holds exactly one RESUME block whose hash differs from
 * the baseline recorded with the rotation request, and the file was modified after `sinceIso`.
 */
export function handoffWrittenSince(
  role: HierarchyRole,
  name: string,
  sinceIso: string,
  opts: ProofOptions,
): boolean {
  return checkHandoffProof(role, name, sinceIso, opts).proven;
}

/** `<board-dir>/rotation.log`: every unproven rotation, escalation and forced restart, one line each. */
export function rotationLogPath(boardDir: string): string {
  return path.join(boardDir, 'rotation.log');
}

/** Append one line to the rotation log. Never throws. */
export function appendRotationLog(boardDir: string, now: Date, line: string): void {
  try {
    mkdirSync(boardDir, { recursive: true });
    appendFileSync(rotationLogPath(boardDir), `${now.toISOString()} ${line}\n`);
  } catch {
    /* the log is a record, never a gate */
  }
}

/** Decision scope of a rotation that never got its proof. */
export const rotationScope = (name: string): string => `session-rotation:${name}`;

/** What a rotation escalation says. */
interface RotationAlarm {
  summary: string;
  body: string;
  options: { id: string; description: string }[];
  recommendedOptionId: string;
  recommendationReason: string;
}

/**
 * File one `session-rotation:<name>` escalation in the decision catalog (the
 * `cli-decisions escalate --route operational` record), reusing an open one. Returns its id.
 */
function fileRotationAlarm(workDir: string, name: string, alarm: RotationAlarm, now: Date): string {
  const scope = rotationScope(name);
  const id = withEventLogLock({ workDir }, () => {
    const open = listDecisions({ workDir }).decisions.find(
      (d) => d.metadata.scope === scope && !isClosedLifecycle(d.status.lifecycle),
    );
    if (open) return open.metadata.id;
    const decisionId = nextDecisionIdDurable({ workDir });
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        decisionId,
        source: 'ad-hoc',
        scope,
        ...alarm,
        reversible: true,
        escalation: { route: 'operational', taskId: scope, parked: false },
        by: 'operator-dispatch',
        now,
      }),
      { workDir },
    );
    return decisionId;
  });
  persistBoardDecisionLog({ workDir });
  return id;
}

const forceRestart = (name: string) => ({
  id: 'force-restart',
  description: `Run cli-hierarchy restart ${name} --force`,
});

/** The escalation of a rotation whose handoff never got its proof. */
export function escalateUnprovenRotation(
  workDir: string,
  name: string,
  reason: string,
  now: Date,
): string {
  return fileRotationAlarm(
    workDir,
    name,
    {
      summary: `${name} is over its context threshold but its handoff is unproven; it was not restarted`,
      body:
        `The rotation grace lapsed without a new RESUME HERE block (${reason}). ` +
        'Ask the session to write its handoff, or restart it with cli-hierarchy restart --force, which loses its unrecorded state.',
      options: [
        {
          id: 'write-handoff',
          description: 'Have the session write its RESUME HERE block, then let it rotate',
        },
        forceRestart(name),
      ],
      recommendedOptionId: 'write-handoff',
      recommendationReason:
        'It keeps the unrecorded state of the session, which a forced restart loses.',
    },
    now,
  );
}

/** AISDLC-1793: the escalation of a session that wrote its handoff and was still not cleared. */
export function escalateUnclearedRotation(workDir: string, name: string, now: Date): string {
  return fileRotationAlarm(
    workDir,
    name,
    {
      summary: `${name} wrote its handoff but was not cleared; it is still over its context threshold`,
      body:
        'The handoff is written (a new RESUME HERE block followed the rotation request), and one more grace period lapsed without the session being cleared. ' +
        'Clear the session so it resumes from that handoff.',
      options: [
        {
          id: 'clear-session',
          description: `Type /clear in ${name}; it resumes from the written handoff`,
        },
        forceRestart(name),
      ],
      recommendedOptionId: 'clear-session',
      recommendationReason: 'The handoff is written, so a clear loses nothing recorded in it.',
    },
    now,
  );
}

/**
 * AISDLC-1770: withdraw every open `session-rotation:` decision nobody can act on any more: its
 * session has left the roster, or the task it runs has a success verdict no older than the session,
 * or (AISDLC-1793) it is measured under its threshold again. Returns the withdrawn ids.
 * `underThreshold` names the sessions measured under it (an unmeasured one is not listed); it is
 * read only when a rotation decision is open.
 * A missing roster, or one with a rejected entry, proves no session is gone, so nothing is written.
 * @throws when the roster cannot be parsed.
 */
export function withdrawGoneRotations(
  workDir: string,
  boardDir: string,
  now: Date,
  underThreshold?: () => ReadonlySet<string>,
): string[] {
  if (!existsSync(rosterPath(boardDir))) return [];
  const { roster, rejected } = readRosterChecked(boardDir);
  if (rejected.length > 0) return [];
  const prefix = rotationScope('');
  const openAlarms = () =>
    listDecisions({ workDir }).decisions.filter(
      (d) => d.metadata.scope.startsWith(prefix) && !isClosedLifecycle(d.status.lifecycle),
    );
  if (openAlarms().length === 0) return [];
  // Measuring the sessions is slow, so it runs before the event-log lock is taken.
  const under = underThreshold?.();
  const withdrawn = withEventLogLock({ workDir }, () => {
    const open = openAlarms();
    const successes = collectVerdicts(boardDir).filter((v) => v.outcome === 'success');
    const ids: string[] = [];
    for (const d of open) {
      const name = d.metadata.scope.slice(prefix.length);
      const session = roster.sessions.find((s) => s.name === name);
      const finished = session && finishedAt(session, successes) !== undefined;
      if (session && !finished && !under?.has(name)) continue;
      appendDecisionEvent(
        // Nobody answered it: the condition cleared.
        makeDecisionWithdrawnEvent({
          decisionId: d.metadata.id,
          reason: !session
            ? `${name} has left the roster`
            : finished
              ? `the task of ${name} (${session.taskId}) has a success verdict`
              : `${name} is under its context threshold again`,
          by: 'framework',
          now,
        }),
        { workDir },
      );
      ids.push(d.metadata.id);
    }
    return ids;
  });
  if (withdrawn.length > 0) persistBoardDecisionLog({ workDir, boardDir });
  return withdrawn;
}

/**
 * AISDLC-1575: `handoff read` names another dated planner handoff whose RESUME HERE block is newer
 * than the one in `file`, the file it reads. "Newer" is a later modification time plus a different
 * block; a day's file that merely inherited the block (same hash) is not.
 */
export function newerResumeElsewhere(file: string): { file: string; mtime: string } | undefined {
  try {
    const mine = lastResumeHash(readOrEmpty(file));
    const mineAt = existsSync(file) ? statSync(file).mtimeMs : 0;
    let best: { file: string; at: number } | undefined;
    for (const n of readdirSync(path.dirname(file))) {
      const candidate = path.join(path.dirname(file), n);
      if (candidate === file || !PLANNER_HANDOFF_FILE.test(n)) continue;
      const at = statSync(candidate).mtimeMs;
      const hash = lastResumeHash(readOrEmpty(candidate));
      if (hash === null || hash === mine || at <= mineAt) continue;
      if (!best || at > best.at) best = { file: candidate, at };
    }
    return best ? { file: best.file, mtime: new Date(best.at).toISOString() } : undefined;
  } catch {
    return undefined;
  }
}
