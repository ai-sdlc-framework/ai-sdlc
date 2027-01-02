/**
 * Expected task cost (RFC-0062 Phase 2).
 *
 * A log-normal model on the ratio of a task's actual cost to the midpoint of its
 * t-shirt size. The location is fitted with Huber weights, so one runaway task
 * cannot drag the estimate the way it drags a mean. Pure: no I/O.
 *
 * @module estimation/cost-model
 */

import type { Bucket } from './types.js';

/** Midpoints of the RFC-0016 §4.1 wall-clock buckets, in minutes; XL (> 2 h) is taken as 3 h. */
export const SIZE_MIDPOINTS: Readonly<Record<Bucket, number>> = {
  XS: 5,
  S: 17.5,
  M: 42.5,
  L: 90,
  XL: 180,
};

/** Huber tuning constant: residuals beyond this many scales are down-weighted. */
const HUBER_K = 1.345;
/** Median absolute deviation to standard deviation, for a normal. */
const MAD_TO_SIGMA = 1.4826;
/** Standard normal 90th percentile. */
const Z90 = 1.2815515655446;

export interface CostSample {
  size: Bucket;
  /** Actual cost of the finished task, in weighted usage units. */
  cost: number;
}

export interface CostModel {
  /** Location of ln(cost / midpoint). */
  mu: number;
  /** Scale of ln(cost / midpoint), outliers clipped. */
  sigma: number;
  samples: number;
}

export interface CostEstimate {
  median: number;
  p90: number;
  /** `ledger`: fitted; `size-midpoint`: no data; `none`: no size estimate. */
  basis: 'ledger' | 'size-midpoint' | 'none';
}

function middle(sorted: number[]): number {
  const at = sorted.length >> 1;
  return sorted.length % 2 ? sorted[at] : (sorted[at - 1] + sorted[at]) / 2;
}

function ascending(values: number[]): number[] {
  return [...values].sort((a, b) => a - b);
}

/** Fit the model; undefined when no sample has a usable cost. */
export function fitCostModel(samples: readonly CostSample[]): CostModel | undefined {
  const x = samples
    .filter((s) => Number.isFinite(s.cost) && s.cost > 0)
    .map((s) => Math.log(s.cost / SIZE_MIDPOINTS[s.size]));
  if (x.length === 0) return undefined;
  let mu = middle(ascending(x));
  const scale = MAD_TO_SIGMA * middle(ascending(x.map((v) => Math.abs(v - mu))));
  const bound = HUBER_K * scale;
  for (let i = 0; i < 50 && bound > 0; i++) {
    let sum = 0;
    let weights = 0;
    for (const v of x) {
      const r = Math.abs(v - mu);
      const w = r > bound ? bound / r : 1;
      sum += w * v;
      weights += w;
    }
    const next = sum / weights;
    const moved = Math.abs(next - mu);
    mu = next;
    if (moved < 1e-9) break;
  }
  // With a zero MAD (half the samples equal) the unclipped spread is the only scale there is.
  const clip = bound > 0 ? bound : Infinity;
  const variance = x.reduce((sum, v) => sum + Math.min(Math.abs(v - mu), clip) ** 2, 0) / x.length;
  return { mu, sigma: Math.sqrt(variance), samples: x.length };
}

/** Median and P90 cost of a task of `size`: midpoint with no data, 1 with no estimate. */
export function estimateCost(model: CostModel | undefined, size: Bucket | undefined): CostEstimate {
  if (!size) return { median: 1, p90: 1, basis: 'none' };
  const mid = SIZE_MIDPOINTS[size];
  if (!model) return { median: mid, p90: mid, basis: 'size-midpoint' };
  const median = mid * Math.exp(model.mu);
  return { median, p90: median * Math.exp(Z90 * model.sigma), basis: 'ledger' };
}
