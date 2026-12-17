/**
 * Where the dispatch board lives. A leaf module with no heavy imports, so CLI entries can name the
 * board directory without loading the board (AISDLC-1658).
 *
 * @module dispatch/board-dir
 */

import { existsSync } from 'node:fs';
import path from 'node:path';

/** Default `boardDir` when callers don't override (resolved against cwd). */
export const DEFAULT_BOARD_DIR = '.ai-sdlc/dispatch';

/** `<root>/.ai-sdlc/dispatch` -> `<root>` when that root has a backlog; else undefined. */
export function repoRootOfBoard(boardDir: string): string | undefined {
  const resolved = path.resolve(boardDir);
  if (path.basename(resolved) !== 'dispatch') return undefined;
  const parent = path.dirname(resolved);
  if (path.basename(parent) !== '.ai-sdlc') return undefined;
  const root = path.dirname(parent);
  return existsSync(path.join(root, 'backlog')) ? root : undefined;
}
