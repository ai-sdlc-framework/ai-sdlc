import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  appendDecisionEvent,
  makeDecisionOpenedEvent,
  makeDecisionWithdrawnEvent,
} from '../decisions/event-log.js';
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

  const decide = (decisionId: string) =>
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        decisionId,
        source: 'ad-hoc',
        by: 'test',
        scope: 'task:AISDLC-1',
        summary: decisionId,
        options: [{ id: 'a', description: 'a' }],
        recommendedOptionId: 'a',
        recommendationReason: 'the only option',
      }),
      { workDir: root },
    );

  it('marks a file of a closed decision once and drops it (AISDLC-1770)', () => {
    decide('DEC-0001');
    appendDecisionEvent(
      makeDecisionWithdrawnEvent({ decisionId: 'DEC-0001', reason: 'moot', by: 'framework' }),
      { workDir: root },
    );
    put('DEC-0001-1.json', esc('DEC-0001'));
    const marker = path.join(dir, 'DEC-0001-1.answered');

    expect(read()).toEqual([]);
    expect(readFileSync(marker, 'utf8')).toBe('decision DEC-0001 is closed (withdrawn)\n');
    writeFileSync(marker, 'untouched');
    expect(read()).toEqual([]);
    expect(readFileSync(marker, 'utf8')).toBe('untouched');
  });

  it('keeps a file that names an open or unknown decision (AISDLC-1770)', () => {
    decide('DEC-0002');
    put('DEC-0002-1.json', esc('DEC-0002'));
    put('DEC-9999-1.json', esc('DEC-9999'));

    expect(
      read()
        .map((i) => i.id)
        .sort(),
    ).toEqual(['DEC-0002-1.json', 'DEC-9999-1.json']);
    expect(existsSync(path.join(dir, 'DEC-0002-1.answered'))).toBe(false);
    expect(existsSync(path.join(dir, 'DEC-9999-1.answered'))).toBe(false);
  });
});
