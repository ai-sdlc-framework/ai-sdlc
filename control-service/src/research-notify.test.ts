/** AISDLC-1665: the batching and failure edges of the research notice. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rosterEntry } from './__test-helpers/fixture.js';
import { queuedNotices } from './__test-helpers/notices.js';
import { createResearchNotifier } from './research-notify.js';

let board: string;
const roster = (text: string) => writeFileSync(path.join(board, 'hierarchy.json'), text);
beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'research-notify-'));
  roster(
    JSON.stringify({
      schemaVersion: 'v1',
      sessions: [
        rosterEntry('planner', { role: 'planner', project: 'p' }),
        rosterEntry('operator-dispatch', { role: 'operator-dispatch', project: 'p' }),
      ],
    }),
  );
});
afterEach(() => rmSync(board, { recursive: true, force: true }));

describe('createResearchNotifier', () => {
  it('flush queues what is waiting, on one line, once', async () => {
    const notifier = createResearchNotifier({ windowMs: 60_000 });
    const first = notifier.notify(board, 'DEC-0001', 'two\r\nlines');
    const again = notifier.notify(board, 'DEC-0001', 'two\r\nlines');
    notifier.flush();
    expect(await first).toBe('queued');
    expect(await again).toBe('queued');
    const notices = queuedNotices(board);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.text).toContain('DEC-0001 two lines;');
  });

  it('reports and logs a roster that cannot be read', async () => {
    roster('{ nope');
    const log = vi.fn();
    const notifier = createResearchNotifier({ windowMs: 1, log });
    expect(await notifier.notify(board, 'DEC-0001', 't')).toBe('not-queued');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('not valid JSON'));
  });
});
