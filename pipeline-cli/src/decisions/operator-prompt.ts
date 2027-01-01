/**
 * AISDLC-1612 — delegated operator answers.
 *
 * An operator decision given in a roster session (the planner) is recorded at operator rank
 * only when the answer cites a message the operator sent: its transcript line uuid and a quote.
 * Claude Code tags every such message `origin.kind: "human"`, whether it was typed at an idle
 * prompt, accepted from a suggestion or sent while the session was working. Task notifications,
 * messages from other sessions and text the plugin sends carry other tags.
 * The one exception is the brief notice, typed into a pane and so tagged human; it is stripped
 * by BRIEF_MESSAGE_PATTERN.
 * This module reads that record; it adds no ledger and no hook.
 *
 * It does not prove the operator typed it: a process with shell access could forge a transcript
 * line. See docs/operations/decision-authority.md.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readSessionRegistry } from '../hierarchy/registry.js';
import { BRIEF_MESSAGE_PATTERN } from '../hierarchy/brief-notify.js';
import { transcriptPath } from '../hierarchy/context-size.js';
import type { OperatorPromptEvidence } from './decision-record.js';

/** Fewest words a partial quote must have; a quote of the whole message may be shorter ("yes"). */
export const MIN_QUOTE_WORDS = 3;

/** How long before the decision record was opened an approval may have been given. */
export const MAX_BEFORE_OPENED_MS = 24 * 60 * 60 * 1000;

/** `promptSource` values the harness gives a message the operator sent. */
const OPERATOR_SOURCES = ['typed', 'suggestion_accepted', 'queued'];

/** The calling session's transcript, resolved from the harness session registry. */
export interface CallerTranscript {
  file: string;
  sessionId: string;
  /** Roster name; lets the check read this session's transcripts from before a `/clear`. */
  name?: string;
}

/**
 * Transcript of the roster session `name`: the registry entry gives the session id and cwd, the
 * harness projects directory gives the file. Undefined when the registry has no such session.
 */
export function resolveCallerTranscript(
  name: string,
  cwd: string,
  configDir: string = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'),
): CallerTranscript | undefined {
  const live = readSessionRegistry(path.join(configDir, 'sessions')).find((r) => r.name === name);
  if (!live?.sessionId) return undefined;
  return {
    file: transcriptPath(path.join(configDir, 'projects'), live.cwd ?? cwd, live.sessionId),
    sessionId: live.sessionId,
    name,
  };
}

/**
 * Text inside a message that the operator did not write. Claude Code repeats the id of a pasted
 * block on its closing tag, so the close must carry the same attributes as the open: a bare close
 * inside the pasted text does not end the block. An unclosed block runs to the end.
 */
const INJECTED_BLOCK =
  /<(system-reminder|task-notification|pasted_content)\b([^>]*)>[\s\S]*?(?:<\/\1\2>|$)/g;

function normalise(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

interface TranscriptLine {
  uuid?: string;
  type?: string;
  isMeta?: boolean;
  promptSource?: string;
  origin?: { kind?: string };
  timestamp?: string;
  message?: { content?: unknown };
  attachment?: {
    type?: string;
    prompt?: unknown;
    commandMode?: string;
    isMeta?: boolean;
    humanTurn?: boolean;
    origin?: { kind?: string };
    timestamp?: string;
  };
}

/** A message sent while the session was working is an attachment line; read it as a prompt line. */
function asPromptLine(rec: TranscriptLine): TranscriptLine {
  const a = rec.attachment;
  if (rec.type !== 'attachment' || a?.type !== 'queued_command') return rec;
  return {
    uuid: rec.uuid,
    type: 'user',
    isMeta: rec.isMeta === true || a.isMeta === true,
    promptSource: a.humanTurn === true && a.commandMode === 'prompt' ? 'queued' : undefined,
    origin: a.origin,
    timestamp: a.timestamp ?? rec.timestamp,
    message: { content: a.prompt },
  };
}

function findLine(file: string, uuid: string): TranscriptLine | undefined {
  for (const raw of readFileSync(file, 'utf-8').split('\n')) {
    if (!raw.includes(uuid)) continue;
    try {
      const rec = JSON.parse(raw) as TranscriptLine;
      if (rec.uuid === uuid) return asPromptLine(rec);
    } catch {
      /* a partial or malformed line is not the cited prompt */
    }
  }
  return undefined;
}

/** True when the harness recorded `name` as the title of the session in `file`. */
function isSessionNamed(file: string, name: string): boolean {
  return readFileSync(file, 'utf-8')
    .split('\n')
    .some((raw) => {
      if (!raw.includes('"custom-title"')) return false;
      try {
        const rec = JSON.parse(raw) as { type?: string; customTitle?: string };
        return rec.type === 'custom-title' && rec.customTitle === name;
      } catch {
        return false;
      }
    });
}

/**
 * The cited line in the calling session's transcript, else in an earlier transcript of the same
 * roster name (a `/clear` starts a new session id). Files last written before `since` are skipped.
 */
function findPrompt(
  uuid: string,
  transcript: CallerTranscript,
  since: number,
): { line: TranscriptLine; sessionId: string } | undefined {
  const own = findLine(transcript.file, uuid);
  if (own) return { line: own, sessionId: transcript.sessionId };
  if (transcript.name === undefined) return undefined;
  const dir = path.dirname(transcript.file);
  for (const entry of readdirSync(dir)) {
    const file = path.join(dir, entry);
    if (!entry.endsWith('.jsonl') || file === transcript.file) continue;
    try {
      if (statSync(file).mtimeMs < since) continue;
      const line = findLine(file, uuid);
      if (line && isSessionNamed(file, transcript.name)) {
        return { line, sessionId: path.basename(entry, '.jsonl') };
      }
    } catch {
      /* removed meanwhile or unreadable: not the cited transcript */
    }
  }
  return undefined;
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) =>
      b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string'
        ? (b as { text: string }).text
        : '',
    )
    .join('\n');
}

export type OperatorPromptCheck =
  { ok: true; evidence: OperatorPromptEvidence } | { ok: false; reason: string };

/**
 * Check a cited prompt. `openedAt` is the decision's `opened` timestamp: the prompt may be up to
 * {@link MAX_BEFORE_OPENED_MS} older, and the evidence then says so.
 * Each failing condition has its own message.
 */
export function checkOperatorPrompt(input: {
  uuid: string;
  quote: string;
  openedAt: string | undefined;
  transcript: CallerTranscript | undefined;
}): OperatorPromptCheck {
  const { uuid, openedAt, transcript } = input;
  const refuse = (why: string): OperatorPromptCheck => ({
    ok: false,
    reason: `--operator-prompt ${uuid} refused: ${why}`,
  });
  const quote = normalise(input.quote);
  const words = quote === '' ? 0 : quote.split(' ').length;
  if (words === 0) return refuse('the quote is empty');
  if (!transcript) {
    return refuse(
      'the calling session has no readable transcript (not found in the session registry)',
    );
  }
  if (!existsSync(transcript.file)) {
    return refuse(`the calling session's transcript does not exist: ${transcript.file}`);
  }
  const opened = Date.parse(openedAt ?? '');
  if (!Number.isFinite(opened)) {
    return refuse(
      'the opened time of the decision is unknown (no local record), so the age of the prompt cannot be checked; bring the record into the local log first',
    );
  }
  const earliest = opened - MAX_BEFORE_OPENED_MS;
  const hit = findPrompt(uuid, transcript, earliest);
  if (!hit) {
    return refuse(`no line with uuid ${uuid} in the transcripts of the calling session`);
  }
  const found = hit.line;
  if (found.type !== 'user') {
    return refuse(`the line is type "${String(found.type)}", not a user prompt`);
  }
  if (found.isMeta === true) {
    return refuse(
      'the line is marked isMeta (an injected reminder), not a prompt the operator sent',
    );
  }
  if (found.origin?.kind !== 'human') {
    return refuse(
      `the line has origin.kind "${String(found.origin?.kind)}", not "human" (a task notification or system message is not an operator prompt)`,
    );
  }
  if (!OPERATOR_SOURCES.includes(String(found.promptSource))) {
    return refuse(
      `the line has promptSource "${String(found.promptSource)}", not one of ${OPERATOR_SOURCES.join(', ')}`,
    );
  }
  const full = normalise(contentText(found.message?.content));
  const typed = normalise(
    contentText(found.message?.content)
      .replace(INJECTED_BLOCK, ' ')
      .replace(BRIEF_MESSAGE_PATTERN, ' '),
  );
  if (!typed.includes(quote)) {
    return refuse(
      full.includes(quote)
        ? 'the quote appears only inside a <system-reminder>, <task-notification> or <pasted_content> block or a framework notice, not in the text the operator sent'
        : 'the quote is not present in the prompt',
    );
  }
  if (words < MIN_QUOTE_WORDS && typed !== quote) {
    return refuse(
      `the quote has ${words} word(s); quote at least ${MIN_QUOTE_WORDS}, or the whole message`,
    );
  }
  const stamp = Date.parse(found.timestamp ?? '');
  if (!Number.isFinite(stamp)) return refuse('the line has no readable timestamp');
  if (stamp < earliest) {
    return refuse(
      `the prompt (${found.timestamp}) is more than 24 hours older than the decision's opened event (${openedAt})`,
    );
  }
  return {
    ok: true,
    evidence: {
      uuid,
      sessionId: hit.sessionId,
      timestamp: found.timestamp as string,
      quote,
      ...(stamp < opened ? { beforeOpened: true as const } : {}),
    },
  };
}
