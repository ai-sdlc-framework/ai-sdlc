import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { listBacklogTasks, showBacklogTask, parseTaskSections } from './index.js';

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

describe('backlog.show detail (AISDLC-1610)', () => {
  const full = [
    '---',
    'id: AISDLC-70',
    'title: Full',
    'status: To Do',
    'priority: high',
    'labels: [rfc-0066]',
    'dependencies: [AISDLC-1]',
    'assignee: ["@me"]',
    'references:',
    '  - a/b.ts',
    'created_date: 2026-12-14',
    "updated_date: '2026-12-15'",
    "completed_date: '2026-12-16'",
    'milestone: m1',
    'parent_task_id: AISDLC-60',
    'parentTaskId: AISDLC-60',
    'dispatchable: false',
    'dispatchableReason: needs a person',
    'blocked:',
    '  reason: waits on x',
    'permittedExternalPaths:',
    '  - /sib',
    'drift_status: flagged',
    '---',
    '',
    '## Description',
    '<!-- SECTION:DESCRIPTION:BEGIN -->',
    'Hello **there**',
    '<!-- SECTION:DESCRIPTION:END -->',
    '',
    '## Acceptance Criteria',
    '- [x] #1 first',
    '- [ ] #2 second',
    '',
    '## Context',
    '```',
    '## not a heading',
    '```',
    '',
  ].join('\n');

  it('types every frontmatter key and orders the sections with parsed criteria', () => {
    writeFileSync(path.join(root, 'backlog', 'tasks', 'full.md'), full);
    const t = showBacklogTask(root, 'AISDLC-70')!;
    expect(t).toMatchObject({
      assignee: ['@me'],
      references: ['a/b.ts'],
      created_date: '2026-12-14',
      updated_date: '2026-12-15',
      completed_date: '2026-12-16',
      milestone: 'm1',
      parent_task_id: 'AISDLC-60',
      parentTaskId: 'AISDLC-60',
      dispatchable: false,
      dispatchableReason: 'needs a person',
      blocked: { reason: 'waits on x' },
      permittedExternalPaths: ['/sib'],
      drift_status: 'flagged',
    });
    expect(t.sections!.map((s) => s.heading)).toEqual([
      'Description',
      'Acceptance Criteria',
      'Context',
    ]);
    expect(t.sections![0]!.markdown).toBe('Hello **there**');
    expect(t.sections![1]!.criteria).toEqual([
      { number: 1, checked: true, text: 'first' },
      { number: 2, checked: false, text: 'second' },
    ]);
    expect(t.sections![2]!.markdown).toContain('## not a heading');
    expect(t.sectionsTruncated).toBeUndefined();
  });

  it('leaves absent keys absent for a task with only the required fields', () => {
    const t = showBacklogTask(root, 'AISDLC-3')!;
    for (const k of [
      'assignee',
      'references',
      'created_date',
      'milestone',
      'dispatchable',
      'blocked',
      'drift_status',
      'permittedExternalPaths',
    ]) {
      expect(t).not.toHaveProperty(k);
    }
    expect(t.sections).toEqual([]);
  });

  it('bounds the body and numbers criteria without a #n', () => {
    const big = `---\nid: X\n---\n## A\n${'x'.repeat(40_000)}\n## B\n${'y'.repeat(40_000)}\n## Acceptance Criteria\n- [X] bare\n`;
    const r = parseTaskSections(big);
    expect(r.truncated).toBe(true);
    expect(r.sections.reduce((n, s) => n + s.markdown.length, 0)).toBeLessThanOrEqual(48 * 1024);
    const many = parseTaskSections(
      `## A\n- [x] #3 c\n${Array.from({ length: 40 }, (_, i) => `## S${i}\n`).join('')}`,
    );
    expect(many.sections).toHaveLength(32);
    expect(many.truncated).toBe(true);
    expect(parseTaskSections('## Acceptance Criteria\n- [X] bare\n').sections[0]!.criteria).toEqual(
      [{ number: 1, checked: true, text: 'bare' }],
    );
  });
});

describe('parseTaskSections comment lines (CodeQL 282)', () => {
  it('drops whole-line comments closed by either HTML terminator', () => {
    const r = parseTaskSections('## A\n<!-- a -->\n  <!-- b --!>  \n<!-->\nkept <!-- c -->\n');
    expect(r.sections[0]!.markdown).toBe('<!-->\nkept <!-- c -->');
  });

  it('handles a hostile comment line in under 100 ms', () => {
    const body = `## A\n${'<!--'.repeat(25_000)}x\n`;
    const start = performance.now();
    parseTaskSections(body);
    expect(performance.now() - start).toBeLessThan(100);
  });
});
