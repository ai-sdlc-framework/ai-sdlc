/**
 * Live-path dispatch ranking (RFC-0062 Phase 1 item 1, DEC-0386).
 *
 * `effective-priority` mode (the default) orders the eligible queue by the tuple
 * `(wave, effectivePriority desc, criticalPathLength desc, ageBonus desc, id)`.
 * Manifest mtime is never a key. `legacy` mode (opt-in) keeps the historical
 * `(wave, manifest priority, mtime)` order and only reports the first
 * divergence from the new order (the shadow line).
 *
 * The mode is read from `ranking:` in `<repo>/.ai-sdlc/dispatch.yaml`;
 * `ranking: legacy` goes back to the old order.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { load as yamlLoad } from 'js-yaml';

import { buildDependencyGraph, type DependencyGraph } from '../deps/dependency-graph.js';
import { computeEffectivePriorities } from '../deps/effective-priority.js';

export type RankingMode = 'legacy' | 'effective-priority';

/** Days of queue age before the age bonus starts, and the span over which it saturates. */
const AGE_GRACE_DAYS = 30;
const AGE_SPAN_DAYS = 180;
const DAY_MS = 86_400_000;

/** Read `ranking:` from `<root>/.ai-sdlc/dispatch.yaml`; only `legacy` opts out. */
export function readRankingMode(root: string | undefined): RankingMode {
  if (!root) return 'effective-priority';
  const file = path.join(root, '.ai-sdlc', 'dispatch.yaml');
  if (!existsSync(file)) return 'effective-priority';
  try {
    const doc = yamlLoad(readFileSync(file, 'utf-8')) as { ranking?: unknown } | null;
    return doc?.ranking === 'legacy' ? 'legacy' : 'effective-priority';
  } catch {
    return 'effective-priority';
  }
}

/** Key inputs for one queued task. */
export interface RankInput {
  taskId: string;
  wave?: number;
  /** Manifest priority number (0 critical, 1 high, 2 medium, 3 low); absent when unknown. */
  priority?: number;
  /** True when `reprioritize` set {@link priority}; it then wins over the task file. */
  pinned?: boolean;
  dispatchedAt?: string;
}

export interface RankKey {
  wave: number;
  effectivePriority: number;
  criticalPathLength: number;
  ageBonus: number;
  id: string;
}

/** clamp((ageDays - 30) / 180, 0, 1) */
export function ageBonus(dispatchedAt: string | undefined, nowMs: number): number {
  const ms = dispatchedAt ? Date.parse(dispatchedAt) : NaN;
  if (Number.isNaN(ms)) return 0;
  const ageDays = (nowMs - ms) / DAY_MS;
  return Math.min(1, Math.max(0, (ageDays - AGE_GRACE_DAYS) / AGE_SPAN_DAYS));
}

/** Expected cost of one task (RFC-0062 `c(u)`). */
export type CostOf = (taskId: string) => number;

/** Largest summed cost of any dependency path from each task to a sink, both ends included. */
function criticalPathCosts(graph: DependencyGraph, costOf: CostOf): Map<string, number> {
  const dependents = new Map<string, string[]>();
  for (const [key, node] of graph.nodes) {
    for (const dep of node.dependencies) {
      const list = dependents.get(dep.toLowerCase()) ?? [];
      list.push(key);
      dependents.set(dep.toLowerCase(), list);
    }
  }
  const memo = new Map<string, number>();
  const visit = (key: string, onStack: Set<string>): number => {
    const known = memo.get(key);
    if (known !== undefined) return known;
    if (onStack.has(key)) return 0; // cycle guard
    onStack.add(key);
    let longest = 0;
    for (const child of dependents.get(key) ?? []) {
      longest = Math.max(longest, visit(child, onStack));
    }
    onStack.delete(key);
    const total = costOf(graph.nodes.get(key)!.id) + longest;
    memo.set(key, total);
    return total;
  };
  for (const key of graph.nodes.keys()) visit(key, new Set());
  return memo;
}

/**
 * Build a key function over the backlog graph under `root` (memoised once per call).
 * With `costOf`, `criticalPathLength` is the path's summed cost instead of its task count.
 */
export function buildRankKeys(
  root: string | undefined,
  nowMs: number,
  costOf?: CostOf,
): (input: RankInput) => RankKey {
  const graph = root ? buildDependencyGraph({ workDir: root }) : undefined;
  const records = graph ? computeEffectivePriorities(graph) : undefined;
  const costs = graph && costOf ? criticalPathCosts(graph, costOf) : undefined;
  return (input) => {
    const rec = records?.get(input.taskId.toLowerCase());
    // Manifest priority 0..3 maps to weight 4..1; absent is medium (2).
    const fallback = typeof input.priority === 'number' ? 4 - input.priority : 2;
    return {
      wave: input.wave ?? 0,
      effectivePriority: rec && !input.pinned ? rec.effectivePriority : fallback,
      criticalPathLength:
        costs?.get(input.taskId.toLowerCase()) ??
        (rec ? rec.criticalPathLength : (costOf?.(input.taskId) ?? 0)),
      ageBonus: ageBonus(input.dispatchedAt, nowMs),
      id: input.taskId,
    };
  };
}

/** Comparator for {@link RankKey}: wave asc, then priority, path and age bonus desc, then id. */
export function compareRankKeys(a: RankKey, b: RankKey): number {
  return (
    a.wave - b.wave ||
    b.effectivePriority - a.effectivePriority ||
    b.criticalPathLength - a.criticalPathLength ||
    b.ageBonus - a.ageBonus ||
    a.id.localeCompare(b.id, 'en', { numeric: true })
  );
}

/** One line naming the first position where two orders differ. */
export function shadowLine(
  legacyIds: string[],
  newIds: string[],
  names = { line: 'ranking', from: 'legacy', to: 'effective-priority' },
): string {
  for (let i = 0; i < Math.max(legacyIds.length, newIds.length); i++) {
    if (legacyIds[i] !== newIds[i]) {
      return `${names.line}: diverges at position ${i + 1}: ${names.from} ${legacyIds[i] ?? '-'}, ${names.to} ${newIds[i] ?? '-'}`;
    }
  }
  return `${names.line}: identical`;
}
