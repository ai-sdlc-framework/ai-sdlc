import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DesignIntentDocument } from '@ai-sdlc/reference';

import { loadConfig } from '../config.js';
import { validateAccessibilityFloorInheritance } from './accessibility-floor.js';

type Floor = { wcagLevel: string; wcagVersion: string };

function did(
  name: string,
  floor: Floor | undefined,
  extra: Record<string, unknown> = {},
): DesignIntentDocument {
  return {
    apiVersion: 'ai-sdlc.io/v1alpha1',
    kind: 'DesignIntentDocument',
    metadata: { name },
    spec: {
      triad: { design: { authority: 'd', ...(floor ? { accessibilityFloor: floor } : {}) } },
      ...extra,
    },
  } as unknown as DesignIntentDocument;
}

const AA = { wcagLevel: 'AA', wcagVersion: '2.2' };
const A = { wcagLevel: 'A', wcagVersion: '2.2' };
const AAA = { wcagLevel: 'AAA', wcagVersion: '2.2' };
const platform = did('platform-x', AA, {
  tessellation: { souls: [{ soulId: 'soul-a', didUri: 'did:platform-x:soul:soul-a' }] },
});
const journey = (accessibility: Floor) => ({ id: 'onboarding', scope: 'soul', accessibility });
const soul = (floor?: Floor, journeys?: unknown[], name = 'soul-a') =>
  did(name, floor, {
    parentTessellation: 'did:platform-x:platform',
    ...(journeys ? { journeys } : {}),
  });

describe('validateAccessibilityFloorInheritance', () => {
  it('rejects a soul that lowers the platform floor', () => {
    const [v] = validateAccessibilityFloorInheritance([platform, soul(A)]);
    expect(v).toMatchObject({
      kind: 'AccessibilityFloorInheritanceViolation',
      soulId: 'soul-a',
      blocking: true,
    });
  });

  it('finds the platform by its URI when the manifest does not list the soul', () => {
    expect(
      validateAccessibilityFloorInheritance([platform, soul(A, undefined, 'soul-z')]),
    ).toHaveLength(1);
  });

  it('passes a soul and a journey that raise the floor', () => {
    expect(validateAccessibilityFloorInheritance([platform, soul(AAA, [journey(AAA)])])).toEqual(
      [],
    );
  });

  it('rejects a journey below the floor its soul inherits', () => {
    const violations = validateAccessibilityFloorInheritance([
      platform,
      soul(undefined, [journey(A)]),
    ]);
    expect(violations).toMatchObject([
      { kind: 'AccessibilityFloorInheritanceViolation', journeyId: 'onboarding' },
    ]);
  });

  it('rejects a variant-scoped journey below the inherited floor', () => {
    const withVariant = did('soul-a', undefined, {
      parentTessellation: 'did:platform-x:platform',
      variants: [{ id: 'bare' }, { id: 'kiosk', journeys: [journey(A)] }],
    });
    expect(validateAccessibilityFloorInheritance([platform, withVariant])).toMatchObject([
      { kind: 'AccessibilityFloorInheritanceViolation', journeyId: 'onboarding' },
    ]);
  });

  it('checks journeys against the soul floor without a platform', () => {
    expect(validateAccessibilityFloorInheritance([soul(AA, [journey(A)])])).toHaveLength(1);
  });

  it('checks nothing when no floor is declared', () => {
    expect(validateAccessibilityFloorInheritance([did('solo', undefined)])).toEqual([]);
    expect(
      validateAccessibilityFloorInheritance([did('solo', undefined, { journeys: [journey(A)] })]),
    ).toEqual([]);
  });
});

describe('loadConfig accessibility floor', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const load = (floor: Floor, imperative: string) => {
    dir = mkdtempSync(join(tmpdir(), 'a11y-floor-'));
    const full = (name: string, f: Floor, parent: boolean) => ({
      apiVersion: 'ai-sdlc.io/v1alpha1',
      kind: 'DesignIntentDocument',
      metadata: { name },
      spec: {
        stewardship: {
          productAuthority: { owner: 'p', approvalRequired: ['p'], scope: ['s'] },
          designAuthority: { owner: 'd', approvalRequired: ['d'], scope: ['s'] },
        },
        soulPurpose: {
          mission: { value: 'm' },
          designPrinciples: [
            {
              id: 'p',
              name: 'n',
              description: 'd',
              measurableSignals: [{ id: 's', metric: 'm', threshold: 1, operator: 'eq' }],
            },
          ],
        },
        designSystemRef: { name: 'ds' },
        triad: {
          design: { authority: 'd', accessibilityFloor: f, imperatives: [imperative] },
          engineering: { authority: 'e' },
          product: { authority: 'p' },
        },
        ...(parent
          ? { tessellation: { souls: [{ soulId: 'soul-a', didUri: 'did:x:soul:soul-a' }] } }
          : { parentTessellation: 'did:x:platform' }),
      },
    });
    const dsb = {
      apiVersion: 'ai-sdlc.io/v1alpha1',
      kind: 'DesignSystemBinding',
      metadata: { name: 'ds' },
      spec: {
        stewardship: {
          designAuthority: { principals: ['d'], scope: ['tokenSchema'] },
          engineeringAuthority: { principals: ['e'], scope: ['catalog'] },
        },
        designToolAuthority: 'collaborative',
        tokens: {
          provider: 'tokens-studio',
          format: 'w3c-dtcg',
          source: { repository: 'org/tokens' },
          versionPolicy: 'minor',
        },
        catalog: { provider: 'storybook-mcp' },
        compliance: { coverage: { minimum: 85 } },
      },
    };
    writeFileSync(join(dir, 'platform.yaml'), JSON.stringify(full('x', AA, true)));
    writeFileSync(join(dir, 'soul.yaml'), JSON.stringify(full('soul-a', floor, false)));
    writeFileSync(join(dir, 'dsb.yaml'), JSON.stringify(dsb));
    return loadConfig(dir);
  };

  it('rejects a lowered floor at load', () => {
    expect(() => load(A, 'calm')).toThrow('AccessibilityFloorInheritanceViolation');
  });

  it('records the imperative lint as an advisory warning', () => {
    const config = load(AAA, 'accessibility-floor: WCAG-AA');
    expect(config.designIntentDocuments).toHaveLength(2);
    expect(config.warnings?.some((w) => w.error.startsWith('advisory: '))).toBe(true);
  });
});
