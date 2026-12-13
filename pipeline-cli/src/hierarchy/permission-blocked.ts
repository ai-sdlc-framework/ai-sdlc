/**
 * Executors blocked on a permission dialog (AISDLC-1549). `cli-hierarchy status` sees the pane; the
 * gap watchdog reads this marker, so a blocked executor is reported in its next report.
 */

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const PERMISSION_BLOCKED_FILE = 'permission-blocked.json';

/** Executor name to the time status first saw its dialog. */
export function readPermissionBlocked(boardDir: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(path.join(boardDir, PERMISSION_BLOCKED_FILE), 'utf8'),
    );
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Record the executors showing a dialog now, keeping the first-seen time; drop the file when none. */
export function syncPermissionBlocked(boardDir: string, names: string[], now: Date): void {
  try {
    const file = path.join(boardDir, PERMISSION_BLOCKED_FILE);
    if (names.length === 0) {
      rmSync(file, { force: true });
      return;
    }
    const before = readPermissionBlocked(boardDir);
    const next: Record<string, string> = {};
    for (const n of names) next[n] = before[n] ?? now.toISOString();
    mkdirSync(boardDir, { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(next) + '\n', 'utf8');
    renameSync(tmp, file);
  } catch {
    /* a marker write must not break status */
  }
}
