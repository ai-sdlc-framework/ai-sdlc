/**
 * Says which parts of an admission score rest on defaults, so a score built
 * from real signals can be told apart from one built from nothing (RFC-0040,
 * DEC-0683 to DEC-0685). Reads the scorer's inputs and result; changes neither.
 *
 * The reasons describe `admission-composite.ts` and `admission-score.ts` in the
 * orchestrator. Update them when the admission composite changes.
 */

import {
  computeDefectRiskFactor,
  computeDesignAuthorityWeight,
  deriveHcDecision,
  hasRecognisedPriority,
  mapIssueToPriorityInput,
  type AdmissionInput,
  type IssueAdmissionResult,
} from '@ai-sdlc/orchestrator';
import type { PriorityInput } from '@ai-sdlc/reference';

export const DIMENSIONS = [
  'soulAlignment',
  'demandPressure',
  'marketForce',
  'executionReality',
  'entropyTax',
  'humanCurve',
  'calibration',
] as const;

export type Dimension = (typeof DIMENSIONS)[number];

export interface DimensionDiagnostic {
  value: number;
  isDefault: boolean;
  reason: string;
}

export interface AdmissionDiagnostics {
  dimensionDefaults: Record<Dimension, DimensionDiagnostic>;
  /** Number of dimensions with at least one real input. */
  dimensionsWithInput: number;
  signalCoverage: string;
  /** Present only when no priority label or field was recognised. */
  priorityWarning?: string;
  recommendation: string;
}

type Explanation = Omit<DimensionDiagnostic, 'value'>;

const real = (reason: string): Explanation => ({ isDefault: false, reason });
const fallback = (reason: string): Explanation => ({ isDefault: true, reason });

function explainSoulAlignment(
  input: AdmissionInput,
  overrides: Partial<PriorityInput>,
  value: number,
): Explanation {
  if (value === 0) return real('vetoed by task status or the security-rejected label');
  if (overrides.soulAlignment !== undefined) return real('set by a label (Backlog label table)');
  // What the labels alone give, without the floor for trusted authors.
  const fromLabels = mapIssueToPriorityInput({
    ...input,
    authorAssociation: 'NONE',
  }).soulAlignment!;
  if (fromLabels !== 0.5 && fromLabels >= value) return real('set by a label (label table)');
  return fallback('no label in the label table raised it; flat default for the author type');
}

function explainDemandPressure(
  input: AdmissionInput,
  merged: PriorityInput,
  overrides: Partial<PriorityInput>,
): Explanation {
  const sources = [
    input.reactionCount > 0 && 'reactions',
    input.commentCount > 0 && 'comments',
    overrides.demandSignal !== undefined && 'demand label',
    overrides.builderConviction !== undefined && 'task references',
    (input.backlogContext?.dependencyCount ?? 0) > 0 && 'dependencies',
    (merged.competitiveDrift ?? 0) > 0 && 'age or scope label',
    computeDefectRiskFactor(input.codeAreaQuality) > 0 && 'code area defect risk',
  ].filter(Boolean);
  return sources.length > 0
    ? real(`derived from ${sources.join(', ')}`)
    : fallback('no reactions, comments, references or demand labels; author type defaults');
}

function explainExecutionReality(
  input: AdmissionInput,
  merged: PriorityInput,
  overrides: Partial<PriorityInput>,
  value: number,
): Explanation {
  // The mapper turns an empty criteria list into complexity 1; that is an assumption too.
  const stated =
    overrides.complexity !== undefined ||
    (input.backlogContext?.acceptanceCriteriaCount ?? 0) > 0 ||
    mapIssueToPriorityInput({ ...input, backlogContext: undefined }).complexity !== undefined;
  const complexity = merged.complexity ?? 5;
  const lowered = value < 1 - complexity / 10 - 1e-9;
  const limit = lowered ? ', lowered by autonomy level or design-system readiness' : '';
  const shown = Number(complexity.toFixed(1));
  if (stated) return real(`derived from complexity ${shown}${limit}`);
  const assumed = `no size label, acceptance criteria or Complexity section; complexity ${shown} assumed${limit}`;
  return lowered ? real(assumed) : fallback(assumed);
}

function explainHumanCurve(input: AdmissionInput): Explanation {
  const sources = [
    hasRecognisedPriority(input) && 'priority',
    input.reactionCount > 0 && 'reactions',
    deriveHcDecision(input) !== 0 && 'linked decision',
    computeDesignAuthorityWeight(input.designAuthoritySignal) !== 0 && 'design authority',
  ].filter(Boolean);
  return sources.length > 0
    ? real(`derived from ${sources.join(', ')}`)
    : fallback('no recognised priority, reactions, linked decision or design-authority signal');
}

function recommend(d: Record<Dimension, DimensionDiagnostic>, priorityMissing: boolean): string {
  if (priorityMissing) return 'Add a priority label (p0 to p3) or set the priority field.';
  if (d.executionReality.isDefault) {
    return 'Add a size label, acceptance criteria or a Complexity section.';
  }
  if (d.soulAlignment.isDefault) return 'Add a label from the soul alignment label table.';
  if (d.demandPressure.isDefault) return 'Add references, reactions or comments to show demand.';
  return 'No action: every label and task input that admission reads for these is present.';
}

export function diagnoseAdmission(
  input: AdmissionInput,
  priorityOverrides: Partial<PriorityInput> | undefined,
  result: Pick<IssueAdmissionResult, 'score'>,
): AdmissionDiagnostics {
  const overrides = priorityOverrides ?? {};
  const defined = Object.fromEntries(
    Object.entries(overrides).filter(([, v]) => v !== undefined),
  ) as Partial<PriorityInput>;
  const merged: PriorityInput = { ...mapIssueToPriorityInput(input), ...defined };
  const values = result.score.dimensions;

  const explanations: Record<Dimension, Explanation> = {
    soulAlignment: explainSoulAlignment(input, overrides, values.soulAlignment),
    demandPressure: explainDemandPressure(input, merged, overrides),
    marketForce: fallback('not scored at admission; fixed at 1 and scored at runtime'),
    executionReality: explainExecutionReality(input, merged, overrides, values.executionReality),
    entropyTax: fallback('not scored at admission; fixed at 0 and scored at runtime'),
    humanCurve: explainHumanCurve(input),
    calibration: fallback('not scored at admission; shown but not multiplied into the composite'),
  };

  const dimensionDefaults = Object.fromEntries(
    DIMENSIONS.map((name) => [name, { value: values[name], ...explanations[name] }]),
  ) as Record<Dimension, DimensionDiagnostic>;
  const dimensionsWithInput = DIMENSIONS.filter((n) => !dimensionDefaults[n].isDefault).length;
  const priorityMissing = !hasRecognisedPriority(input);

  return {
    dimensionDefaults,
    dimensionsWithInput,
    signalCoverage: `${dimensionsWithInput} of ${DIMENSIONS.length} dimensions have real input`,
    ...(priorityMissing
      ? {
          priorityWarning:
            'No priority label or priority field was recognised; explicit priority is scored as 0.',
        }
      : {}),
    recommendation: recommend(dimensionDefaults, priorityMissing),
  };
}

export interface BatchItem {
  composite: number;
  diagnostics: AdmissionDiagnostics;
}

/** Plain-text report over the scored items of `--report-batch` (RFC-0040 §4.2). */
export function formatBatchReport(items: BatchItem[], skipped: string[]): string {
  const total = items.length;
  const composites = items.map((i) => i.composite);
  const lowest = Math.min(...composites);
  const highest = Math.max(...composites);
  return [
    'PPA Batch Diagnostic Report',
    `Scored: ${total}`,
    '',
    'Default-value rate per dimension:',
    ...DIMENSIONS.map((name) => {
      const count = items.filter((i) => i.diagnostics.dimensionDefaults[name].isDefault).length;
      return `  ${name}: ${count}/${total} at default`;
    }),
    '',
    `Composite score: lowest ${lowest.toFixed(4)}, highest ${highest.toFixed(4)}, range ${(highest - lowest).toFixed(4)}`,
    `Skipped ids: ${skipped.join(', ') || 'none'}`,
  ].join('\n');
}
