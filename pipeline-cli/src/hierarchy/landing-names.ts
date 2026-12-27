/**
 * Accepted head branch names (AISDLC-1799): `shared/landing-branches.json`, which the plugin's
 * pull request guard reads too. Loaded with `require` because `module: Node16` has no import
 * attributes.
 */
import { createRequire } from 'node:module';

export const LANDING_NAMES = createRequire(import.meta.url)(
  '../../shared/landing-branches.json',
) as Record<
  | 'filePrefix'
  | 'updatePrefix'
  | 'closePrefix'
  | 'docsPrefix'
  | 'depsPrefix'
  | 'decisionsSyncHead'
  | 'envelopeHeadPattern'
  | 'issueBranchPattern'
  | 'taskBranchPattern'
  | 'taskTitlePattern',
  string
>;
