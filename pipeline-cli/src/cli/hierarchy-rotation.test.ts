import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { listDecisions } from '../decisions/projection.js';
import { markRotation, rotationLogPath } from '../hierarchy/handoff-proof.js';
import type { HierarchyDeps } from '../hierarchy/index.js';
import { writeRoster } from '../hierarchy/roster.js';
import { escalateRotation } from './hierarchy-rotation.js';

const T0 = new Date('2026-11-26T21:45:28.000Z');
const NAME = 'executor-alpha';

let tmp: string;
let boardDir: string;
let deps: HierarchyDeps;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'hierarchy-rotation-'));
  boardDir = path.join(tmp, '.ai-sdlc', 'dispatch');
  mkdirSync(boardDir, { recursive: true });
  deps = {
    boardDir,
    now: () => T0,
    run: () => ({ status: 0, stdout: '', stderr: '' }),
  } as unknown as HierarchyDeps;
  writeRoster(boardDir, {
    schemaVersion: 'v1',
    sessions: [
      {
        name: NAME,
        role: 'executor',
        tmuxSession: NAME,
        tmuxWindow: NAME,
        paneId: '',
        pid: 1,
        model: 'sonnet',
        permissionMode: 'default',
        startedAt: T0.toISOString(),
        status: 'running',
      },
    ],
  });
});
afterEach(() => removeFixtureDir(tmp));

const decisions = () => listDecisions({ workDir: tmp }).decisions;
const log = () => readFileSync(rotationLogPath(boardDir), 'utf-8');

/** Request a rotation and write the RESUME HERE block after it. */
function writeProvenHandoff(): void {
  const { file } = markRotation('executor', NAME, { boardDir, now: () => T0 });
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '## RESUME HERE\nnext: merge\n');
  const after = new Date(T0.getTime() + 60_000);
  utimesSync(file, after, after);
}

describe('escalateRotation (AISDLC-1793)', () => {
  it('files no decision for a proven handoff and writes the log line', () => {
    writeProvenHandoff();
    expect(escalateRotation(deps, tmp, NAME)).toBeUndefined();
    expect(decisions()).toEqual([]);
    expect(log()).toContain(`handoff written; not restarting ${NAME}`);
    expect(log()).not.toContain('unproven');
  });

  it('files one decision naming the uncleared session after the second grace', () => {
    writeProvenHandoff();
    const id = escalateRotation(deps, tmp, NAME, true);
    expect(escalateRotation(deps, tmp, NAME, true)).toBe(id);
    expect(decisions()).toHaveLength(1);
    expect(JSON.stringify(decisions()[0])).toContain('wrote its handoff but was not cleared');
    expect(log()).toContain(`handoff written but ${NAME} was not cleared; escalated ${id}`);
  });

  it('escalates an unproven handoff', () => {
    markRotation('executor', NAME, { boardDir, now: () => T0 });
    const id = escalateRotation(deps, tmp, NAME);
    expect(id).toBeDefined();
    expect(JSON.stringify(decisions()[0])).toContain('handoff is unproven');
    expect(log()).toContain('handoff unproven');
  });

  it('escalates when no rotation request is recorded', () => {
    expect(escalateRotation(deps, tmp, NAME)).toBeDefined();
    expect(log()).toContain('no rotation request is recorded');
  });
});
