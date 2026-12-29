import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import {
  effectiveAccessibilityFloor,
  findAccessibilityFloorLowerings,
  lintDesignImperatives,
} from './design-vertex.js';
import type { AccessibilityFloor, DesignIntentDocument } from './types.js';
import { validate } from './validation.js';

const EXAMPLES = fileURLToPath(
  new URL('../../../spec/examples/design-intent-documents', import.meta.url),
);

function loadExample(file: string): DesignIntentDocument {
  return parse(readFileSync(join(EXAMPLES, file), 'utf-8')) as DesignIntentDocument;
}

function withDesign(design: Record<string, unknown>): DesignIntentDocument {
  const did = loadExample('soul-a.did.yaml');
  Object.assign(did.spec.triad.design, design);
  return did;
}

const AA: AccessibilityFloor = { wcagLevel: 'AA', wcagVersion: '2.2' };

describe('design vertex schema (RFC-0027 §6.1)', () => {
  it('validates the existing example DIDs unchanged', () => {
    for (const file of readdirSync(EXAMPLES)) {
      const result = validate('DesignIntentDocument', loadExample(file));
      expect(result.errors ?? [], file).toEqual([]);
    }
  });

  it('accepts all five structured fields', () => {
    const result = validate(
      'DesignIntentDocument',
      withDesign({
        accessibilityFloor: { ...AA, conformanceTarget: 100, identityClass: 'core' },
        componentPolicy: {
          mode: 'catalog-only',
          exceptions: [{ component: 'x', decisionRef: 'DEC-0042', expires: '2027-03-31' }],
        },
        authoredAgainst: { tokenVersion: '1.4.0' },
        voiceRef: { source: 'brandIdentity' },
        principles: [
          { id: 'one-action', statement: 's', verification: 'deterministic', ruleRef: 'r' },
          { id: 'recoverable', statement: 's', verification: 'judgment' },
        ],
      }),
    );
    expect(result.errors ?? []).toEqual([]);
  });

  it.each(['deterministic', 'rendered'])('rejects a %s principle without ruleRef', (v) => {
    const result = validate(
      'DesignIntentDocument',
      withDesign({ principles: [{ id: 'p', statement: 's', verification: v }] }),
    );
    expect(result.valid).toBe(false);
  });
});

describe('accessibility floor inheritance', () => {
  it('reports every lowered value', () => {
    const lowerings = findAccessibilityFloorLowerings(
      { ...AA, reducedMotion: 'required' },
      { wcagLevel: 'A', wcagVersion: '2.1', minTargetSizePx: 20, reducedMotion: 'recommended' },
    );
    expect(lowerings.map((l) => l.field)).toEqual([
      'wcagLevel',
      'wcagVersion',
      'minTargetSizePx',
      'reducedMotion',
    ]);
  });

  it('passes a raised floor and an absent side', () => {
    const raised: AccessibilityFloor = { ...AA, wcagLevel: 'AAA', minTargetSizePx: 44 };
    expect(findAccessibilityFloorLowerings(AA, raised)).toEqual([]);
    expect(findAccessibilityFloorLowerings(undefined, AA)).toEqual([]);
    expect(findAccessibilityFloorLowerings(AA, undefined)).toEqual([]);
  });

  it('takes the stricter value per field as the effective floor', () => {
    expect(effectiveAccessibilityFloor(AA, undefined)).toEqual(AA);
    expect(effectiveAccessibilityFloor(undefined, AA)).toEqual(AA);
    expect(
      effectiveAccessibilityFloor(
        { ...AA, minTargetSizePx: 44 },
        { wcagLevel: 'AAA', wcagVersion: '2.0', minTargetSizePx: 10 },
      ),
    ).toEqual({ wcagLevel: 'AAA', wcagVersion: '2.2', minTargetSizePx: 44 });
  });

  it('applies the WCAG target size of the parent level when none is declared', () => {
    const aaa: AccessibilityFloor = { wcagLevel: 'AAA', wcagVersion: '2.1' };
    expect(findAccessibilityFloorLowerings(aaa, { ...aaa, minTargetSizePx: 24 })[0]).toMatchObject({
      field: 'minTargetSizePx',
      parentValue: 44,
    });
  });
});

describe('lintDesignImperatives', () => {
  it('flags an accessibility floor written as an imperative', () => {
    const [advisory] = lintDesignImperatives(
      withDesign({ imperatives: ['accessibility-floor: WCAG-AA'] }),
    );
    expect(advisory).toMatchObject({ field: 'accessibilityFloor' });
  });

  it('leaves other imperatives alone', () => {
    expect(lintDesignImperatives(withDesign({ imperatives: ['voice-register: precise'] }))).toEqual(
      [],
    );
    expect(lintDesignImperatives(withDesign({ imperatives: undefined }))).toEqual([]);
  });
});
