/**
 * AJV tests for `accessibility-audit.v1.schema.json` (AISDLC-1403 AC #1).
 *
 * RFC-0018 OQ-6 Engineering amendment (v0.4.1) item 1: an audit record needs
 * `auditor` and `reportUrl`, and a `partial` audit needs `statesCovered`.
 * Whether each covered id is a state of the journey is checked by the loader
 * (`validateAccessibilityAudit` in the orchestrator), which has the journey.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { accessibilityAuditV1Schema } from './generated-schemas.js';

const _Ajv2020 = Ajv2020 as unknown as typeof Ajv2020.default;
const _addFormats = addFormats as unknown as typeof addFormats.default;

const FULL = {
  apiVersion: 'ai-sdlc.io/v1alpha1',
  kind: 'AccessibilityAudit',
  metadata: { journey: 'spry-engage/onboarding' },
  spec: {
    auditedAt: '2026-05-04',
    scope: 'full',
    auditor: 'Acme Accessibility Team',
    reportUrl: 'https://example.com/reports/onboarding-vpat.pdf',
  },
};

const PARTIAL = {
  ...FULL,
  metadata: { journey: 'spry-engage/annual-test/submit-results' },
  spec: { ...FULL.spec, scope: 'partial', statesCovered: ['profile-complete'] },
};

function without(spec: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...spec };
  delete copy[key];
  return copy;
}

describe('accessibility-audit.v1.schema.json', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let validate: any;

  beforeAll(() => {
    const ajv = new _Ajv2020({ allErrors: true, strict: false });
    _addFormats(ajv);
    validate = ajv.compile(accessibilityAuditV1Schema);
  });

  it('accepts a full audit and a partial audit with statesCovered', () => {
    expect(validate(FULL), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(PARTIAL), JSON.stringify(validate.errors)).toBe(true);
  });

  it('rejects an audit without auditor', () => {
    expect(validate({ ...FULL, spec: without(FULL.spec, 'auditor') })).toBe(false);
    expect(JSON.stringify(validate.errors)).toContain('auditor');
  });

  it('rejects an audit without reportUrl', () => {
    expect(validate({ ...FULL, spec: without(FULL.spec, 'reportUrl') })).toBe(false);
    expect(JSON.stringify(validate.errors)).toContain('reportUrl');
  });

  it('rejects scope partial without statesCovered', () => {
    expect(validate({ ...PARTIAL, spec: without(PARTIAL.spec, 'statesCovered') })).toBe(false);
    expect(JSON.stringify(validate.errors)).toContain('statesCovered');
  });

  it('rejects an empty statesCovered, a non-date auditedAt and an unknown scope', () => {
    expect(validate({ ...PARTIAL, spec: { ...PARTIAL.spec, statesCovered: [] } })).toBe(false);
    expect(validate({ ...FULL, spec: { ...FULL.spec, auditedAt: '2026-05-04T00:00:00Z' } })).toBe(
      false,
    );
    expect(validate({ ...FULL, spec: { ...FULL.spec, scope: 'automated-scan' } })).toBe(false);
  });

  it('rejects a malformed journey URI, wrong kind and unknown fields', () => {
    expect(validate({ ...FULL, metadata: { journey: 'onboarding' } })).toBe(false);
    expect(validate({ ...FULL, kind: 'MetricSnapshot' })).toBe(false);
    expect(validate({ ...FULL, spec: { ...FULL.spec, verified: true } })).toBe(false);
  });
});
