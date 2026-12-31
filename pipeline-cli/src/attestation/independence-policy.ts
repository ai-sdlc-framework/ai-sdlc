/**
 * RFC-0046 Phase 4: the per-repo `requiredTier` policy. Independence is opt-in (OQ-5): nothing
 * blocks until a repository commits a policy file. `cli-attestation verdict-check`
 * (AISDLC-1933) reads it at the base ref, whether it runs under `ai-sdlc/pr-ready` or in a
 * ship step.
 *
 * @module attestation/independence-policy
 */

import type { Runner } from '../runtime/exec.js';

/** RFC-0046's three independence tiers, weakest to strongest. */
export type IndependenceTier = 'none' | 'attested' | 'isolated';

/** Total order over {@link IndependenceTier} — higher number = stronger claim. */
export const INDEPENDENCE_TIER_ORDER: Record<IndependenceTier, number> = {
  none: 0,
  attested: 1,
  isolated: 2,
};

function isIndependenceTier(value: unknown): value is IndependenceTier {
  return value === 'none' || value === 'attested' || value === 'isolated';
}

/** Per-repo independence policy (`.ai-sdlc/independence-policy.yaml`). */
export interface IndependencePolicy {
  /** Minimum tier the repo requires. Default `'none'` (no enforcement). */
  requiredTier: IndependenceTier;
}

/** Default policy applied when no config file exists — zero behavior change. */
export const DEFAULT_INDEPENDENCE_POLICY: IndependencePolicy = { requiredTier: 'none' };

/** Repo-root-relative path of the policy file. */
export const INDEPENDENCE_POLICY_PATH = '.ai-sdlc/independence-policy.yaml';

/**
 * AISDLC-1933: load the policy as committed at `ref` (the base branch, never the head or the
 * working tree, so a change cannot lower the tier that judges it). A file absent at `ref` is
 * {@link DEFAULT_INDEPENDENCE_POLICY}; a git error or a malformed file throws (fail closed).
 */
export async function loadIndependencePolicyAt(
  runner: Runner,
  cwd: string,
  ref: string,
): Promise<IndependencePolicy> {
  const git = async (args: string[]): Promise<string> => {
    const r = await runner('git', args, { cwd, allowFailure: true });
    if (r.code !== 0) {
      throw new Error(`cannot read ${INDEPENDENCE_POLICY_PATH} at ${ref}: ${r.stderr.trim()}`);
    }
    return r.stdout;
  };
  // `ls-tree` tells an absent file apart from a failed read without parsing git's messages.
  const listed = await git(['ls-tree', '--full-tree', ref, '--', INDEPENDENCE_POLICY_PATH]);
  if (!listed.trim()) return { ...DEFAULT_INDEPENDENCE_POLICY };
  const text = await git(['show', `${ref}:${INDEPENDENCE_POLICY_PATH}`]);
  return parseIndependencePolicyYaml(text, `${ref}:${INDEPENDENCE_POLICY_PATH}`);
}

/** The stronger of two requirements; an omitted one counts as `none`. */
export function stricterTier(a: IndependenceTier, b: IndependenceTier = 'none'): IndependenceTier {
  return INDEPENDENCE_TIER_ORDER[b] > INDEPENDENCE_TIER_ORDER[a] ? b : a;
}

/**
 * Parse the flat `requiredTier: <tier>` policy YAML. Blank lines, `#` comments (whole-line or
 * trailing) and `---` are ignored, quoted values are unwrapped. Anything else (an unknown key,
 * a line without a colon, an unknown tier) throws: a typo must not silently read as `none`.
 */
export function parseIndependencePolicyYaml(
  yaml: string,
  sourcePath = '<inline>',
): IndependencePolicy {
  let requiredTier: IndependenceTier | undefined;
  for (const rawLine of yaml.split('\n')) {
    const line = rawLine.replace(/(^|\s)#.*$/, '').trim();
    if (!line || line === '---') continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx < 0 || line.slice(0, colonIdx).trim() !== 'requiredTier') {
      throw new Error(`${sourcePath}: unrecognized line ${JSON.stringify(line)}`);
    }
    const value = stripQuotes(line.slice(colonIdx + 1).trim());
    if (!isIndependenceTier(value)) {
      throw new Error(
        `${sourcePath}: invalid requiredTier ${JSON.stringify(value)} — must be one of 'none', 'attested', 'isolated'`,
      );
    }
    requiredTier = value;
  }
  return { requiredTier: requiredTier ?? DEFAULT_INDEPENDENCE_POLICY.requiredTier };
}

function stripQuotes(raw: string): string {
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1);
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) return raw.slice(1, -1);
  return raw;
}
