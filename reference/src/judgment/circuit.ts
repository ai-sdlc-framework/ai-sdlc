/**
 * Per-definition circuit for billed calls whose answers never match (AISDLC-1598).
 *
 * After `threshold` consecutive billed calls of one definition whose answers failed
 * `answerMatches`, the definition is skipped (`definition-circuit-open`) until its
 * version changes. It reacts to a defect in the definition's own question set, not to a
 * provider rate or quota limit, so it never sleeps, spaces or caps calls. A call whose
 * answers match resets the count. Other definitions are unaffected.
 */

import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_CIRCUIT_THRESHOLD = 5;

export interface JudgmentCircuit {
  /** True when the definition at this version is skipped. Never throws. */
  isOpen(judgmentId: string, version: number): boolean;
  /** Record one billed call: `matched` false for unusable answers. Never throws. */
  record(judgmentId: string, version: number, matched: boolean): void;
}

interface CircuitEntry {
  version: number;
  failures: number;
}

function validEntry(v: unknown): v is CircuitEntry {
  const e = v as Partial<CircuitEntry> | null;
  return (
    typeof e === 'object' &&
    e !== null &&
    Number.isInteger(e.version) &&
    Number.isInteger(e.failures) &&
    (e.failures as number) >= 0
  );
}

/** Circuit state held in memory, optionally persisted by `load`/`save`. */
export function createJudgmentCircuit(
  opts: {
    threshold?: number;
    load?: () => Record<string, unknown>;
    save?: (state: Record<string, CircuitEntry>) => void;
  } = {},
): JudgmentCircuit {
  const threshold = Math.max(1, opts.threshold ?? DEFAULT_CIRCUIT_THRESHOLD);
  let memory: Record<string, CircuitEntry> = {};
  const read = (): Record<string, CircuitEntry> => {
    let raw: Record<string, unknown>;
    try {
      raw = opts.load ? opts.load() : memory;
    } catch {
      raw = memory;
    }
    const out: Record<string, CircuitEntry> = {};
    for (const [id, v] of Object.entries(raw)) if (validEntry(v)) out[id] = v;
    return out;
  };
  return {
    isOpen(id, version) {
      const e = read()[id];
      return !!e && e.version === version && e.failures >= threshold;
    },
    record(id, version, matched) {
      try {
        const state = read();
        const e = state[id];
        const prior = e && e.version === version ? e.failures : 0;
        if (matched && prior === 0) return; // nothing to reset: write nothing
        state[id] = { version, failures: matched ? 0 : prior + 1 };
        memory = state;
        opts.save?.(state);
      } catch {
        // a store failure never changes the result
      }
    },
  };
}

/** Circuit persisted at `<artifactsDir>/_judgment/circuit.json` so it holds across processes. */
export function createFileJudgmentCircuit(
  artifactsDir: string,
  opts: { threshold?: number } = {},
): JudgmentCircuit {
  const dir = join(artifactsDir, '_judgment');
  const path = join(dir, 'circuit.json');
  return createJudgmentCircuit({
    ...(opts.threshold !== undefined ? { threshold: opts.threshold } : {}),
    load: () => {
      try {
        const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
        return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
      } catch {
        return {};
      }
    },
    save: (state) => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${path}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, path);
    },
  });
}
