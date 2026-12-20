/** The planner notices queued on a board for the dispatch session, oldest first. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export function queuedNotices(board: string): { to: string; text: string }[] {
  const dir = path.join(board, 'message-requests');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .map(
      (f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { to: string; text: string },
    );
}
