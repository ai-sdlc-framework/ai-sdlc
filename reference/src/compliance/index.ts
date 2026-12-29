export type { RegulatoryFramework, ComplianceControl, ControlMapping } from './mappings.js';

export {
  AI_SDLC_CONTROLS,
  EU_AI_ACT_MAPPINGS,
  NIST_AI_RMF_MAPPINGS,
  ISO_42001_MAPPINGS,
  ISO_12207_MAPPINGS,
  OWASP_ASI_MAPPINGS,
  CSA_ATF_MAPPINGS,
  getMappingsForFramework,
  REGULATORY_FRAMEWORKS,
} from './mappings.js';

export {
  checkCompliance,
  checkAllFrameworks,
  getAllControlIds,
  type ComplianceCoverageReport,
} from './checker.js';

// CompliancePosture (RFC-0022): read here so the orchestrator and pipeline-cli
// apply the same loader rules.
export {
  loadCompliancePosture,
  DEFAULT_COMPLIANCE_MANIFEST_PATH,
  type LoadCompliancePostureOptions,
} from './posture-loader.js';
export {
  composePostureDerivedGates,
  type ComposerOptions,
  type CompositionResult,
} from './posture-composer.js';
export {
  MissingComplianceAttestation,
  MissingDerivedGateOverrideNotes,
  UnknownRegime,
  CompliancePostureValidationError,
} from './posture-errors.js';
export {
  BASELINE_DERIVED_GATES,
  BASELINE_POSTURE,
  type CompliancePosture,
  type Regime,
  type DerivedGates,
  type PartialDerivedGatesOverrides,
  type AuditExportSpec,
} from './posture-types.js';
