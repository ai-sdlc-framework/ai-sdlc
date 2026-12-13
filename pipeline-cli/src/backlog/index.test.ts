import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { listBacklogTasks, showBacklogTask } from './index.js';

let root: string;
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'backlog-read-'));
  mkdirSync(path.join(root, 'backlog', 'tasks'), { recursive: true });
  mkdirSync(path.join(root, 'backlog', 'completed'), { recursive: true });
  for (let i = 1; i <= 5; i++) {
    writeFileSync(
      path.join(root, 'backlog', 'tasks', `t${i}.md`),
      `---\nid: AISDLC-${i}\ntitle: T${i}\n---\nbody\n`,
    );
  }
  writeFileSync(
    path.join(root, 'backlog', 'completed', 'c.md'),
    '---\nid: AISDLC-9\ntitle: done\n---\n',
  );
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('backlog read seam', () => {
  it('lists open tasks paged', () => {
    const p1 = listBacklogTasks(root, 'open', { limit: 2 });
    expect(p1.items.map((t) => t.id)).toEqual(['AISDLC-1', 'AISDLC-2']);
    expect(p1.total).toBe(5);
    expect(p1.cursor).toBe('2');
    const p3 = listBacklogTasks(root, 'open', { limit: 2, cursor: '4' });
    expect(p3.items.map((t) => t.id)).toEqual(['AISDLC-5']);
    expect(p3.cursor).toBeNull();
  });

  it('enforces the page limit in code', () => {
    expect(listBacklogTasks(root, 'open', { limit: 100000 }).items).toHaveLength(5);
    expect(listBacklogTasks(root, 'open', { limit: 0 }).items.length).toBeGreaterThan(0);
  });

  it('lists completed tasks and reports a missing backlog', () => {
    expect(listBacklogTasks(root, 'completed').items.map((t) => t.id)).toEqual(['AISDLC-9']);
    const none = listBacklogTasks(path.join(root, 'nope'), 'open');
    expect(none.items).toEqual([]);
    expect(none.error).not.toBeNull();
  });

  it('shows one task by id', () => {
    expect(showBacklogTask(root, 'aisdlc-3')?.title).toBe('T3');
    expect(showBacklogTask(root, 'AISDLC-404')).toBeNull();
    expect(showBacklogTask(root, '  ')).toBeNull();
  });
});
