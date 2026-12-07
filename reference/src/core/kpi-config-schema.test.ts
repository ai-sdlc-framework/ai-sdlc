import { describe, expect, it } from 'vitest';
import { validateKpiConfig, validateResource } from './validation.js';

const entry = { target: 24, window: '7d', owner: 'operator-dispatch', breachAfter: '24h' };
const doc = {
  apiVersion: 'ai-sdlc.io/v1alpha1',
  kind: 'KpiConfig',
  metadata: { name: 'kpi' },
  spec: { 'time-to-land': entry },
};

describe('KpiConfig schema', () => {
  it('accepts a valid document, also through the config directory walk', () => {
    expect(validateKpiConfig(doc).valid).toBe(true);
    expect(validateResource(doc).skipped).toBeUndefined();
    expect(validateResource(doc).valid).toBe(true);
  });

  it('rejects unknown KPIs and bad fields', () => {
    expect(validateKpiConfig({ ...doc, spec: { 'landed-per-day': entry } }).valid).toBe(false);
    for (const bad of [{ target: '24' }, { window: '0d' }, { owner: 'nobody' }]) {
      expect(
        validateKpiConfig({ ...doc, spec: { 'time-to-land': { ...entry, ...bad } } }).valid,
      ).toBe(false);
    }
  });
});
