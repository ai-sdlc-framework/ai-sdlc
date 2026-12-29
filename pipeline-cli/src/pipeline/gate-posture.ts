/**
 * What the declared compliance posture (`.ai-sdlc/compliance.yaml`, RFC-0022)
 * requires of the untrusted-PR gate (RFC-0043 G7, OQ-5).
 *
 * `workDir` MUST be the base-branch checkout: a posture that exists only in the
 * PR head is never read. The posture only tightens: it never makes an author
 * trusted and never turns the gate off.
 *
 * @module pipeline/gate-posture
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  BASELINE_DERIVED_GATES,
  DEFAULT_COMPLIANCE_MANIFEST_PATH,
  composePostureDerivedGates,
  loadCompliancePosture,
} from '@ai-sdlc/reference';
import type { ComplianceRegime } from './sandbox-runner.js';

export interface GatePosture {
  /** The MicroVM regime the posture declares, or `none`. */
  regime: ComplianceRegime;
  /** True when the gate must run even with `AI_SDLC_UNTRUSTED_PR_GATE` off. */
  gateMandatory: boolean;
}

/** Posture regime ids (regime-mappings.yaml) that require MicroVM isolation. */
const SANDBOX_REGIME_BY_ID: Readonly<Record<string, ComplianceRegime>> = {
  HIPAA: 'hipaa',
  'FedRAMP-High': 'fedramp-high',
  'PCI-DSS-L1': 'pci-dss-level-1',
};

/**
 * Read the posture of the checkout at `workDir`. A missing file requires
 * nothing; an invalid file or an unknown regime throws.
 */
export function loadGatePosture(workDir: string): GatePosture {
  if (!existsSync(join(workDir, DEFAULT_COMPLIANCE_MANIFEST_PATH))) {
    return { regime: 'none', gateMandatory: false };
  }
  const [posture] = loadCompliancePosture({ projectRoot: workDir });
  const { regimes, derivedGates } = posture!.spec;
  // The composer ignores derivedGates when no regime is declared; apply them here.
  const gates =
    regimes.length > 0
      ? composePostureDerivedGates(posture!).derivedGates
      : { ...BASELINE_DERIVED_GATES, ...derivedGates };
  const regime = regimes.map((r) => SANDBOX_REGIME_BY_ID[r.id]).find((r) => r !== undefined);
  return {
    regime: regime ?? 'none',
    gateMandatory:
      gates.attestationRequired === true && gates.reviewerAuthorityModel === 'allowlist+role',
  };
}
