/**
 * Results a run already has, read from files for `cli-staged-review prepare`: the developer's
 * build, test, lint and format results (Stage 0) and the patch-coverage report (Stage 1).
 * Both readers keep only what they recognise; anything else is absent, never guessed.
 *
 * @module review-risk-map/run-results
 */

import type { RiskMapVerifications } from './types.js';

const KEYS = ['build', 'test', 'lint', 'format'] as const;
const STATUSES: readonly string[] = ['passed', 'failed', 'skipped'];

export interface PatchCoverage {
  percent?: number;
  /** Changed lines the report names as uncovered, per repository-relative file. */
  lines: Map<string, number[]>;
}

function objectOf(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return undefined;
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === 'object' && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** A `{ build, test, lint, format }` object, or a developer return that holds one. */
export function parseVerifications(text: string | undefined): RiskMapVerifications | undefined {
  const obj = objectOf(text);
  const source = (obj?.verifications ?? obj) as Record<string, unknown> | undefined;
  const out: RiskMapVerifications = {};
  for (const key of KEYS) {
    const status = source?.[key];
    if (typeof status === 'string' && STATUSES.includes(status)) {
      out[key] = status as RiskMapVerifications['build'];
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The `--json` output of the patch-coverage gate (`scripts/check-pr-patch-coverage.mjs`). */
export function parsePatchCoverage(text: string | undefined): PatchCoverage | undefined {
  const obj = objectOf(text);
  if (!obj || !Array.isArray(obj.perFile)) return undefined;
  const lines = new Map<string, number[]>();
  for (const entry of obj.perFile as { file?: unknown; uncoveredLines?: unknown }[]) {
    if (typeof entry?.file !== 'string' || !Array.isArray(entry.uncoveredLines)) continue;
    const valid = entry.uncoveredLines.filter(
      (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1,
    );
    if (valid.length > 0) lines.set(entry.file, valid);
  }
  const pct = obj.patchPct;
  return {
    lines,
    ...(typeof pct === 'number' && pct >= 0 && pct <= 100 ? { percent: pct } : {}),
  };
}
