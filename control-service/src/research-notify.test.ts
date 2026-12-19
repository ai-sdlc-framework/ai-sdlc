/** AISDLC-1665: the batching and failure edges of the research notice. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rosterEntry } from './__test-helpers/fixture.js';
import { createResearchNotifier } from './research-notify.js';

let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'research-notify-'));
  writeFileSync(
    path.join(board, 'hierarchy.json'),
    JSON.stringify({
      schemaVersion: 'v1',
      sessions: [rosterEntry('planner', { role: 'planner', project: 'p' })],
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(board, { recursive: true, force: true });
});

describe('createResearchNotifier', () => {
  it('flush sends what is queued, on one line, once', async () => {
    const send = vi.fn();
    const notifier = createResearchNotifier({ windowMs: 60_000, send, exists: () => true });
    const first = notifier.notify(board, 'DEC-0001', 'two\r\nlines');
    const again = notifier.notify(board, 'DEC-0001', 'two\r\nlines');
    notifier.flush();
    expect(await first).toBe(true);
    expect(await again).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![1]).toContain('DEC-0001 two lines;');
  });

  it('gives up on a send that never settles', async () => {
    vi.useFakeTimers();
    const log = vi.fn();
    const notifier = createResearchNotifier({
      send: () => new Promise<void>(() => {}),
      exists: () => true,
      log,
    });
    const reached = notifier.notify(board, 'DEC-0001', 't');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await reached).toBe(false);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('timed out'));
  });
});
