import { describe, expect, it } from 'vitest';

import { estimateCost, fitCostModel, SIZE_MIDPOINTS, type CostSample } from './cost-model.js';

const samples = (...costs: number[]): CostSample[] => costs.map((cost) => ({ size: 'M', cost }));

describe('cost model', () => {
  it('a single large outlier moves the median less than it moves a mean', () => {
    const base = [900, 950, 1000, 1050, 1100];
    const dirty = [...base, 100_000];
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    const median = (v: number[]) => estimateCost(fitCostModel(samples(...v)), 'M').median;
    expect(median(dirty) - median(base)).toBeGreaterThan(0);
    expect(median(dirty) - median(base)).toBeLessThan((mean(dirty) - mean(base)) / 20);
  });

  it('returns median and P90 scaled by the size midpoint', () => {
    const model = fitCostModel(samples(425, 850, 1700));
    const m = estimateCost(model, 'M');
    expect(m.basis).toBe('ledger');
    expect(m.median).toBeCloseTo(850, 6);
    expect(m.p90).toBeGreaterThan(m.median);
    expect(estimateCost(model, 'L').median).toBeCloseTo((850 * 90) / 42.5, 6);
  });

  it('falls back to the size midpoint with no data and to 1 with no estimate', () => {
    expect(fitCostModel([])).toBeUndefined();
    expect(fitCostModel(samples(0, Number.NaN))).toBeUndefined();
    expect(estimateCost(undefined, 'S')).toEqual({
      median: SIZE_MIDPOINTS.S,
      p90: SIZE_MIDPOINTS.S,
      basis: 'size-midpoint',
    });
    expect(estimateCost(fitCostModel(samples(100)), undefined)).toEqual({
      median: 1,
      p90: 1,
      basis: 'none',
    });
  });

  it('keeps a spread when most samples are equal (zero MAD)', () => {
    const model = fitCostModel(samples(100, 100, 100, 400))!;
    expect(model.sigma).toBeGreaterThan(0);
    expect(estimateCost(model, 'M').median).toBeCloseTo(100, 6);
  });
});
