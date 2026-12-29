/**
 * RFC-0027 Part A: structured design vertex helpers.
 *
 * Accessibility floor inheritance is tighten-only: a child may raise a parent
 * value and may not lower it (§5.1.1). The imperative lint is advisory (§6.8).
 */

import type { AccessibilityFloor, DesignIntentDocument } from './types.js';

const LEVEL_ORDER = { A: 1, AA: 2, AAA: 3 } as const;
const VERSION_ORDER = { '2.0': 1, '2.1': 2, '2.2': 3 } as const;
const MOTION_ORDER = { recommended: 1, required: 2 } as const;

export interface AccessibilityFloorLowering {
  field: 'wcagLevel' | 'wcagVersion' | 'minTargetSizePx' | 'reducedMotion';
  parentValue: string | number;
  childValue: string | number;
}

/**
 * Target size in force for a floor: the declared value, else the WCAG
 * requirement for the level (SC 2.5.5 at AAA from 2.1, SC 2.5.8 at 2.2 AA).
 */
function targetSizePx(floor: AccessibilityFloor): number {
  if (floor.minTargetSizePx !== undefined) return floor.minTargetSizePx;
  if (floor.wcagLevel === 'AAA' && floor.wcagVersion !== '2.0') return 44;
  if (floor.wcagLevel === 'AA' && floor.wcagVersion === '2.2') return 24;
  return 0;
}

/** Every value `child` declares that is weaker than the one `parent` requires. */
export function findAccessibilityFloorLowerings(
  parent: AccessibilityFloor | undefined,
  child: AccessibilityFloor | undefined,
): AccessibilityFloorLowering[] {
  if (!parent || !child) return [];
  const lowerings: AccessibilityFloorLowering[] = [];
  if (LEVEL_ORDER[child.wcagLevel] < LEVEL_ORDER[parent.wcagLevel]) {
    lowerings.push({
      field: 'wcagLevel',
      parentValue: parent.wcagLevel,
      childValue: child.wcagLevel,
    });
  }
  if (VERSION_ORDER[child.wcagVersion] < VERSION_ORDER[parent.wcagVersion]) {
    lowerings.push({
      field: 'wcagVersion',
      parentValue: parent.wcagVersion,
      childValue: child.wcagVersion,
    });
  }
  if (child.minTargetSizePx !== undefined && child.minTargetSizePx < targetSizePx(parent)) {
    lowerings.push({
      field: 'minTargetSizePx',
      parentValue: targetSizePx(parent),
      childValue: child.minTargetSizePx,
    });
  }
  if (
    child.reducedMotion &&
    parent.reducedMotion &&
    MOTION_ORDER[child.reducedMotion] < MOTION_ORDER[parent.reducedMotion]
  ) {
    lowerings.push({
      field: 'reducedMotion',
      parentValue: parent.reducedMotion,
      childValue: child.reducedMotion,
    });
  }
  return lowerings;
}

/** The floor in force for a child: per field, the stricter of parent and child. */
export function effectiveAccessibilityFloor(
  parent: AccessibilityFloor | undefined,
  child: AccessibilityFloor | undefined,
): AccessibilityFloor | undefined {
  if (!parent || !child) return child ?? parent;
  const effective: AccessibilityFloor = { ...parent, ...child };
  for (const { field } of findAccessibilityFloorLowerings(parent, child)) {
    Object.assign(effective, { [field]: parent[field] ?? targetSizePx(parent) });
  }
  return effective;
}

export interface DesignImperativeAdvisory {
  imperative: string;
  /** The structured `triad.design` field the imperative looks like. */
  field: 'accessibilityFloor' | 'componentPolicy' | 'authoredAgainst' | 'voiceRef' | 'principles';
  message: string;
}

const IMPERATIVE_PATTERNS: ReadonlyArray<[RegExp, DesignImperativeAdvisory['field']]> = [
  [/^\s*accessibility(-floor)?\s*:|\bwcag\b/i, 'accessibilityFloor'],
  [/^\s*component-(policy|catalog)\s*:/i, 'componentPolicy'],
  [/^\s*(token-version|catalog-version|authored-against)\s*:/i, 'authoredAgainst'],
  [/^\s*voice(-ref)?\s*:/i, 'voiceRef'],
  [/^\s*(interaction-)?principles?\s*:/i, 'principles'],
];

/** Advisory (RFC-0027 §6.8): free-text imperatives that look like a structured field. */
export function lintDesignImperatives(did: DesignIntentDocument): DesignImperativeAdvisory[] {
  const advisories: DesignImperativeAdvisory[] = [];
  for (const imperative of did.spec.triad?.design?.imperatives ?? []) {
    const match = IMPERATIVE_PATTERNS.find(([pattern]) => pattern.test(imperative));
    if (!match) continue;
    advisories.push({
      imperative,
      field: match[1],
      message:
        `imperative '${imperative}' on DesignIntentDocument '${did.metadata.name}' looks like ` +
        `triad.design.${match[1]}; declare it there so it can be checked`,
    });
  }
  return advisories;
}
