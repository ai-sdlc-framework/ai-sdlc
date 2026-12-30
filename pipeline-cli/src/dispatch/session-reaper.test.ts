/**
 * The cancel back-channel (AISDLC-481): signal round-trip and its acknowledgment.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ensureBoardDirs } from './board.js';
import {
  cancelFilePath,
  readCancelSignal,
  writeCancelSignal,
  type CancelSignal,
} from './sessions.js';
import { honorCancelIfRequested } from './session-reaper.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

function mkBoardDir(): string {
  const tmp = mkdtempSync(path.join(tmpdir(), 'session-reaper-test-'));
  return path.join(tmp, 'dispatch');
}

/** Read all filenames in failed/ (returns [] if dir absent). */
function listFailed(boardDir: string): string[] {
  const failedDir = path.join(boardDir, 'failed');
  return existsSync(failedDir) ? readdirSync(failedDir) : [];
}

let boardDir: string;

beforeEach(() => {
  boardDir = mkBoardDir();
  ensureBoardDirs(boardDir);
});

afterEach(() => {
  removeFixtureDir(path.dirname(boardDir));
});

// ---------------------------------------------------------------------------
// AC-5.2 — cancel signal honored at step boundary
// ---------------------------------------------------------------------------

describe('AC-5.2 cancel signal honored at step boundary', () => {
  it('returns true and consumes the cancel signal when one exists', () => {
    const taskId = 'AISDLC-481';
    const now = () => new Date('2026-06-01T10:00:00.000Z');

    const signal: CancelSignal = {
      schemaVersion: 'v1',
      taskId,
      cancelledAt: now().toISOString(),
      reason: 'operator requested cancel',
      cancelledBy: 'orchestrator-session-abc',
    };
    writeCancelSignal(boardDir, signal);

    const result = honorCancelIfRequested(boardDir, taskId, { now });

    expect(result).toBe(true);

    // Signal file removed.
    expect(readCancelSignal(boardDir, taskId)).toBeNull();
  });

  it('returns false and writes no diagnostic when no cancel signal', () => {
    const taskId = 'AISDLC-481';

    const result = honorCancelIfRequested(boardDir, taskId);

    expect(result).toBe(false);
    expect(listFailed(boardDir)).toEqual([]);
  });

  it('writes a board diagnostic on cancel so Conductor sees it', () => {
    const taskId = 'AISDLC-481';
    const now = () => new Date('2026-06-01T10:00:00.000Z');

    writeCancelSignal(boardDir, {
      schemaVersion: 'v1',
      taskId,
      cancelledAt: now().toISOString(),
      reason: 'test cancel',
    });

    honorCancelIfRequested(boardDir, taskId, { now });

    // Board failed/ directory should have a diagnostic.
    expect(listFailed(boardDir).length).toBeGreaterThan(0);
  });

  it('removes the cancel signal once honored (idempotent on crash recovery)', () => {
    const taskId = 'AISDLC-481';
    writeCancelSignal(boardDir, {
      schemaVersion: 'v1',
      taskId,
      cancelledAt: new Date().toISOString(),
    });

    honorCancelIfRequested(boardDir, taskId);

    // Signal must be gone after honor.
    expect(readCancelSignal(boardDir, taskId)).toBeNull();
  });

  it('includes decisionId in diagnostic notes when provided', () => {
    const taskId = 'AISDLC-481';
    const now = () => new Date('2026-06-01T12:00:00.000Z');

    writeCancelSignal(boardDir, {
      schemaVersion: 'v1',
      taskId,
      cancelledAt: now().toISOString(),
    });

    honorCancelIfRequested(boardDir, taskId, { now, decisionId: 'DEC-0042' });

    // Check that the diagnostic in failed/ mentions the decisionId.
    const failedDir = path.join(boardDir, 'failed');
    const entries = existsSync(failedDir) ? readdirSync(failedDir) : [];
    const found = entries.some((e) => {
      try {
        const content = readFileSync(path.join(failedDir, e), 'utf-8');
        return content.includes('DEC-0042');
      } catch {
        return false;
      }
    });
    expect(found).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// CancelSignal round-trip (sessions.ts helpers)
// ---------------------------------------------------------------------------

describe('CancelSignal round-trip', () => {
  it('writes and reads a cancel signal', () => {
    const taskId = 'AISDLC-481';
    const signal: CancelSignal = {
      schemaVersion: 'v1',
      taskId,
      cancelledAt: '2026-06-01T10:00:00.000Z',
      reason: 'test',
      cancelledBy: 'conductor',
    };
    writeCancelSignal(boardDir, signal);
    const read = readCancelSignal(boardDir, taskId);
    expect(read).toEqual(signal);
  });

  it('returns null when no cancel signal file exists', () => {
    expect(readCancelSignal(boardDir, 'AISDLC-999')).toBeNull();
  });

  it('does not leave a .tmp file after write', () => {
    const taskId = 'AISDLC-481';
    writeCancelSignal(boardDir, {
      schemaVersion: 'v1',
      taskId,
      cancelledAt: new Date().toISOString(),
    });
    const tmpPath = cancelFilePath(boardDir, taskId) + '.tmp';
    expect(existsSync(tmpPath)).toBe(false);
  });
});
