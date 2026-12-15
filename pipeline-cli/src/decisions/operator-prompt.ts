/**
 * AISDLC-1612 — delegated operator answers.
 *
 * An operator decision typed into a roster session (the planner) is recorded at operator rank
 * only when the answer cites a prompt the operator typed: its transcript line uuid and a quote.
 * Claude Code writes every prompt to the session transcript and tags a typed one
 * (`origin.kind: "human"`, `promptSource: "typed"`); task notifications and injected reminders
 * carry other tags. This module reads that record; it adds no ledger and no hook.
 *
 * It does not prove the operator typed it: a process with shell access could forge a transcript
 * line. See docs/operations/decision-authority.md.
 */

import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readSessionRegistry } from '../hierarchy/registry.js';
import { transcriptPath } from '../hierarchy/context-size.js';
import type { OperatorPromptEvidence } from './decision-record.js';

/** Fewest words a quote must have to count as evidence. */
export const MIN_QUOTE_WORDS = 3;

/** The calling session's transcript, resolved from the harness session registry. */
export interface CallerTranscript {
  file: string;
  sessionId: string;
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
  };
}

const INJECTED_BLOCK = /<(system-reminder|task-notification|pasted_content)\b[^>]*>[\s\S]*?<\/\1>/g;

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
 * Check a cited prompt. `openedAt` is the decision's `opened` timestamp: the prompt must be newer.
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
  if (words < MIN_QUOTE_WORDS) {
    return refuse(`the quote has ${words} word(s); at least ${MIN_QUOTE_WORDS} are required`);
  }
  if (!transcript) {
    return refuse(
      'the calling session has no readable transcript (not found in the session registry)',
    );
  }
  if (!existsSync(transcript.file)) {
    return refuse(`the calling session's transcript does not exist: ${transcript.file}`);
  }
  let found: TranscriptLine | undefined;
  for (const raw of readFileSync(transcript.file, 'utf-8').split('\n')) {
    if (!raw.includes(uuid)) continue;
    try {
      const rec = JSON.parse(raw) as TranscriptLine;
      if (rec.uuid === uuid) {
        found = rec;
        break;
      }
    } catch {
      /* a partial or malformed line is not the cited prompt */
    }
  }
  if (!found) return refuse(`no line with uuid ${uuid} in the calling session's transcript`);
  if (found.type !== 'user') {
    return refuse(`the line is type "${String(found.type)}", not a user prompt`);
  }
  if (found.isMeta === true) {
    return refuse(
      'the line is marked isMeta (an injected reminder), not a prompt the operator typed',
    );
  }
  if (found.origin?.kind !== 'human') {
    return refuse(
      `the line has origin.kind "${String(found.origin?.kind)}", not "human" (a task notification or system message is not an operator prompt)`,
    );
  }
  if (found.promptSource !== 'typed') {
    return refuse(`the line has promptSource "${String(found.promptSource)}", not "typed"`);
  }
  const full = normalise(contentText(found.message?.content));
  const typed = normalise(contentText(found.message?.content).replace(INJECTED_BLOCK, ' '));
  if (!typed.includes(quote)) {
    return refuse(
      full.includes(quote)
        ? 'the quote appears only inside a <system-reminder>, <task-notification> or <pasted_content> block, not in the text the operator typed'
        : 'the quote is not present in the prompt',
    );
  }
  const stamp = Date.parse(found.timestamp ?? '');
  if (!Number.isFinite(stamp)) return refuse('the line has no readable timestamp');
  if (openedAt !== undefined && !(stamp > Date.parse(openedAt))) {
    return refuse(
      `the prompt (${found.timestamp}) is not newer than the decision's opened event (${openedAt})`,
    );
  }
  return {
    ok: true,
    evidence: {
      uuid,
      sessionId: transcript.sessionId,
      timestamp: found.timestamp as string,
      quote,
    },
  };
}
