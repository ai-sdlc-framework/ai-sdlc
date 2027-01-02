import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { writeHeartbeat } from '../dispatch/board.js';
import { listDecisions } from '../decisions/projection.js';
import { markRotation, rotationLogPath } from '../hierarchy/handoff-proof.js';
import type { HierarchyDeps } from '../hierarchy/index.js';
import { writeRoster } from '../hierarchy/roster.js';
import { escalateRotation, rotationProgress } from './hierarchy-rotation.js';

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

describe('rotationProgress (AISDLC-2002)', () => {
  const row = {
    entry: { role: 'executor' as const },
    inflightTask: 'AISDLC-1',
    phase: 'awaiting-reviewers',
    contextTokens: 121_000,
    overThreshold: true,
  };

  it('reports nothing for a session under its threshold', () => {
    expect(rotationProgress(boardDir, { ...row, overThreshold: false })).toEqual({});
  });

  it('reports the phase and heartbeat of the claim, and the upper limit', () => {
    mkdirSync(path.join(boardDir, 'inflight'), { recursive: true });
    writeFileSync(path.join(boardDir, 'inflight', 'AISDLC-1.dispatch.json'), '{}');
    writeHeartbeat(boardDir, {
      taskId: 'AISDLC-1',
      workerId: NAME,
      workerKind: 'in-session-agent',
      startedAt: T0.toISOString(),
      lastHeartbeat: T0.toISOString(),
    });
    expect(rotationProgress(boardDir, row)).toEqual({
      phase: 'awaiting-reviewers',
      lastHeartbeat: T0.toISOString(),
    });
    expect(rotationProgress(boardDir, { ...row, contextTokens: 180_000 })).toMatchObject({
      overCeiling: true,
    });
  });

  it('omits what it cannot read', () => {
    expect(
      rotationProgress(boardDir, { entry: { role: 'executor' }, overThreshold: true }),
    ).toEqual({});
  });
});
