/**
 * The second reader of the timeline (AISDLC-1695): the desktop app's plain-text log
 * (`desktop-app/src-tauri/src/logging.rs`), one record per line as
 * `[YYYY-MM-DD H:MM:SS.ffffff +00:00:00][level][source] message`, in UTC (the hour is not padded). A line without that
 * head continues the record before it (a stack trace). The records name no project, task or
 * trace id.
 *
 * @module telemetry/desktop-log
 */

import { homedir } from 'node:os';
import path from 'node:path';

export const DESKTOP_LOG_DIR_ENV = 'AI_SDLC_DESKTOP_LOG_DIR';
/** The active file and the rotated ones (`desktop_<date>.log`). */
export const DESKTOP_LOG_FILE = /^desktop(_[0-9_-]+)?\.log$/;

const APP_ID = 'dev.ai-sdlc.desktop';
const HEAD =
  /^\[(\d{4}-\d{2}-\d{2}) (\d{1,2}):(\d{2}:\d{2}(?:\.\d+)?) \+00:00(?::00)?\]\[(trace|debug|info|warn|error|fatal)\]\[([a-z-]{1,40})\] (.*)$/;

export interface DesktopRecord {
  ts: string;
  level: 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  /** `desktop-rust` or `desktop-web`. */
  component: string;
  msg: string;
}

/** The platform log folder of the app. */
export function desktopLogDir(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const override = env[DESKTOP_LOG_DIR_ENV]?.trim();
  if (override) return path.resolve(override);
  const home = env.HOME || homedir();
  if (platform === 'darwin') return path.join(home, 'Library', 'Logs', APP_ID);
  if (platform === 'win32') {
    return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), APP_ID, 'logs');
  }
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), APP_ID, 'logs');
}

/** The records of complete lines, and how many lines belong to none. */
export function parseDesktopLog(lines: readonly string[]): {
  records: DesktopRecord[];
  malformed: number;
} {
  const records: DesktopRecord[] = [];
  let malformed = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const m = HEAD.exec(line);
    const ts = m
      ? Date.parse(`${m[1]}T${m[2]!.padStart(2, '0')}:${m[3]!.slice(0, 9)}Z`)
      : Number.NaN;
    if (m && Number.isFinite(ts)) {
      records.push({
        ts: new Date(ts).toISOString(),
        level: m[4] === 'trace' ? 'debug' : (m[4] as DesktopRecord['level']),
        component: m[5]!,
        msg: m[6]!,
      });
    } else if (!line.startsWith('[') && records.length > 0) {
      // Only the first line of a message is printed, so a continuation adds nothing.
      continue;
    } else {
      malformed++;
    }
  }
  return { records, malformed };
}
