/**
 * RFC-0027 §5.1.1: accessibility floor inheritance, platform to soul to journey.
 *
 * A soul is checked against its platform's floor. Journeys (variant-scoped ones
 * included, since variants inherit the soul floor) are checked by the RFC-0018
 * journey validator with the soul's effective floor as the parent floor.
 */

import {
  effectiveAccessibilityFloor,
  findAccessibilityFloorLowerings,
  type DesignIntentDocument,
} from '@ai-sdlc/reference';

import {
  validateJourneyDeclarations,
  type JourneyDeclarationInput,
} from './inheritance-validator.js';

export interface AccessibilityFloorInheritanceViolation {
  readonly kind: 'AccessibilityFloorInheritanceViolation';
  readonly soulId: string;
  /** Absent when the soul itself lowers the platform floor. */
  readonly journeyId?: string;
  readonly message: string;
  readonly blocking: true;
}

/** The platform DID that lists `soul` in its manifest, or that its URI names. */
function findPlatform(
  soul: DesignIntentDocument,
  dids: readonly DesignIntentDocument[],
): DesignIntentDocument | undefined {
  const parent = soul.spec.parentTessellation;
  if (!parent) return undefined;
  const soulId = soul.metadata.labels?.['ai-sdlc.io/soul-id'] ?? soul.metadata.name;
  const platforms = dids.filter((d) => d !== soul && d.spec.tessellation);
  return (
    platforms.find((d) => d.spec.tessellation?.souls.some((s) => s.soulId === soulId)) ??
    platforms.find((d) => parent === d.metadata.name || parent.split(':')[1] === d.metadata.name)
  );
}

export function validateAccessibilityFloorInheritance(
  dids: readonly DesignIntentDocument[],
): AccessibilityFloorInheritanceViolation[] {
  const violations: AccessibilityFloorInheritanceViolation[] = [];
  const violation = (soulId: string, message: string, journeyId?: string): void => {
    violations.push({
      kind: 'AccessibilityFloorInheritanceViolation',
      soulId,
      ...(journeyId !== undefined ? { journeyId } : {}),
      message,
      blocking: true,
    });
  };

  for (const did of dids) {
    const soulId = did.metadata.name;
    const platformFloor = findPlatform(did, dids)?.spec.triad.design.accessibilityFloor;
    const ownFloor = did.spec.triad.design.accessibilityFloor;

    for (const l of findAccessibilityFloorLowerings(platformFloor, ownFloor)) {
      violation(
        soulId,
        `Soul '${soulId}' declares accessibilityFloor.${l.field}=${l.childValue}, below the ` +
          `platform floor ${l.parentValue}. Floors are tighten-only (RFC-0027 §5.1.1).`,
      );
    }

    const floor = effectiveAccessibilityFloor(platformFloor, ownFloor);
    if (!floor) continue;
    const spec = did.spec as {
      journeys?: JourneyDeclarationInput[];
      variants?: { journeys?: JourneyDeclarationInput[] }[];
    };
    const journeys = [
      ...(spec.journeys ?? []),
      ...(spec.variants?.flatMap((v) => v.journeys ?? []) ?? []),
    ];
    const events = validateJourneyDeclarations({
      soulId,
      journeys,
      parentWcagLevel: floor.wcagLevel,
      parentWcagVersion: floor.wcagVersion,
    });
    for (const event of events) {
      if (
        event.kind === 'JourneyInheritanceViolation' &&
        (event.violationClass === 'wcagLevel-lowered-below-parent' ||
          event.violationClass === 'wcagVersion-earlier-than-parent')
      ) {
        violation(soulId, event.message, event.journeyId);
      }
    }
  }
  return violations;
}
