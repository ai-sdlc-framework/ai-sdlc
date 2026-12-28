/**
 * The one write of the transcript settings (AISDLC-1815): `cleanupPeriodDays` in the Claude Code
 * settings file and the size limit of this machine. No other key of the settings file changes, and
 * no transcript is deleted here.
 *
 * @module hierarchy/transcripts-write
 */

import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { now as clockNow } from '../clock.js';
import {
  claudeSettingsFile,
  readClaudeSettings,
  readTranscriptSize,
  TRANSCRIPT_DAYS_DEFAULT,
  TRANSCRIPT_DAYS_MAX,
  TRANSCRIPT_DAYS_MIN,
  TRANSCRIPT_LIMIT_MAX_GB,
  transcriptLimitFile,
  transcriptStateDir,
  transcriptsOlderThan,
} from './transcripts.js';

export interface TranscriptChange {
  cleanupPeriodDays?: number;
  limitGb?: number;
  /** The caller was shown what a lower number of days deletes and accepted it. */
  confirmLower?: boolean;
}

export type TranscriptWriteResult =
  | { ok: true }
  | { ok: false; reason: string; confirm: { files: number; bytes: number } }
  | { ok: false; reason: string };

const whole = (v: unknown, min: number, max: number): boolean =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Replaces a file in one step, keeping its mode; a symlink keeps pointing at what it did. */
function replaceFile(file: string, text: string): void {
  let target = file;
  let mode = 0o600;
  try {
    target = realpathSync(file);
    mode = statSync(target).mode & 0o777;
  } catch {
    /* a new file */
  }
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode });
  chmodSync(tmp, mode);
  renameSync(tmp, target);
}

export function setTranscriptSettings(
  home: string,
  change: TranscriptChange,
  by: string,
  now: Date = clockNow(),
): TranscriptWriteResult {
  const { cleanupPeriodDays: days, limitGb } = change;
  if (days === undefined && limitGb === undefined) {
    return { ok: false, reason: 'Nothing to change.' };
  }
  if (days !== undefined && !whole(days, TRANSCRIPT_DAYS_MIN, TRANSCRIPT_DAYS_MAX)) {
    return {
      ok: false,
      reason: `Days kept is a whole number from ${TRANSCRIPT_DAYS_MIN} to ${TRANSCRIPT_DAYS_MAX}.`,
    };
  }
  if (limitGb !== undefined && !whole(limitGb, 1, TRANSCRIPT_LIMIT_MAX_GB)) {
    return { ok: false, reason: 'The limit is a whole number of GB, 1 or more.' };
  }

  if (days !== undefined) {
    const read = readClaudeSettings(home);
    if (!read.ok) return read;
    const raw = read.settings.cleanupPeriodDays;
    // A value that is no number counts as longer than any, so it is confirmed.
    const current =
      raw === undefined ? TRANSCRIPT_DAYS_DEFAULT : typeof raw === 'number' ? raw : Infinity;
    if (days < current && !change.confirmLower) {
      const size = readTranscriptSize(home);
      if (!size) {
        return {
          ok: false,
          reason: 'The transcripts are not measured yet; try again in a few minutes.',
        };
      }
      return {
        ok: false,
        reason: 'A lower number deletes transcripts and needs a confirmation.',
        confirm: transcriptsOlderThan(size, days),
      };
    }
    if (raw !== days) {
      const next = { ...read.settings, cleanupPeriodDays: days };
      replaceFile(claudeSettingsFile(home), `${JSON.stringify(next, null, 2)}\n`);
    }
  }
  if (limitGb !== undefined) {
    replaceFile(transcriptLimitFile(home), `${JSON.stringify({ limitGb })}\n`);
  }
  mkdirSync(transcriptStateDir(home), { recursive: true, mode: 0o700 });
  const record = {
    at: now.toISOString(),
    by,
    ...(days === undefined ? {} : { cleanupPeriodDays: days }),
    ...(limitGb === undefined ? {} : { limitGb }),
  };
  appendFileSync(join(transcriptStateDir(home), 'changes.jsonl'), `${JSON.stringify(record)}\n`, {
    mode: 0o600,
  });
  return { ok: true };
}
