import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readEscalationToAnswer, type WatchdogContext } from './handoff-readers.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const opened = vi.hoisted(() => [] as string[]);
vi.mock('node:fs', async (orig) => {
  const actual = await orig<typeof import('node:fs')>();
  return {
    ...actual,
    default: actual,
    readFileSync: ((...a: Parameters<typeof actual.readFileSync>) => {
      opened.push(String(a[0]));
      return actual.readFileSync(...a);
    }) as typeof actual.readFileSync,
  };
});

const AT = '2026-01-01T00:00:00.000Z';

describe('escalation files with an answered marker (AISDLC-1697)', () => {
  let root: string;
  let dir: string;
  const put = (name: string, body: string) => writeFileSync(path.join(dir, name), body);
  const esc = (taskId: string, over: Record<string, unknown> = {}) =>
    JSON.stringify({ taskId, createdAt: AT, ...over });
  const read = () =>
    readEscalationToAnswer({
      boardDir: path.join(root, 'board'),
      repoRoot: root,
      now: new Date(),
      isAlive: () => true,
    } as unknown as WatchdogContext);

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'esc-'));
    dir = path.join(root, 'board', 'escalations');
    mkdirSync(dir, { recursive: true });
    opened.length = 0;
  });
  afterEach(() => removeFixtureDir(root));

  it('does not open a file that has a marker', () => {
    put('AISDLC-1-1.json', esc('AISDLC-1'));
    put('AISDLC-1-1.answered', 'ruled\n');
    put('AISDLC-2-1.json', esc('AISDLC-2'));

    expect(read()).toEqual([{ id: 'AISDLC-2-1.json', since: AT, detail: 'AISDLC-2' }]);
    expect(opened).toContain(path.join(dir, 'AISDLC-2-1.json'));
    expect(opened).not.toContain(path.join(dir, 'AISDLC-1-1.json'));
  });

  it('keeps open, answeredAt and completed-task results, and leaves existing files as they were', () => {
    mkdirSync(path.join(root, 'backlog', 'completed'), { recursive: true });
    writeFileSync(path.join(root, 'backlog', 'completed', 'aisdlc-5 - done.md'), '');
    const files: Record<string, string> = {
      'AISDLC-3-1.json': esc('AISDLC-3'),
      'AISDLC-4-1.json': esc('AISDLC-4', { answeredAt: AT }),
      'AISDLC-5-1.json': esc('AISDLC-5'),
      'AISDLC-6-1.json': esc('AISDLC-6'),
      'AISDLC-6-1.answered': 'ruled\n',
    };
    for (const [name, body] of Object.entries(files)) put(name, body);

    expect(read().map((i) => i.id)).toEqual(['AISDLC-3-1.json']);
    for (const [name, body] of Object.entries(files)) {
      expect(readFileSync(path.join(dir, name), 'utf8')).toBe(body);
    }
    expect(existsSync(path.join(dir, 'AISDLC-4-1.answered'))).toBe(false);
  });
});
