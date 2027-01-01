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

/** The result of one git call, sync or async. */
interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

// `ls-tree` tells an absent file apart from a failed read without parsing git's messages.
const listArgs = (ref: string): string[] => [
  'ls-tree',
  '--full-tree',
  ref,
  '--',
  INDEPENDENCE_POLICY_PATH,
];
const showArgs = (ref: string): string[] => ['show', `${ref}:${INDEPENDENCE_POLICY_PATH}`];

function stdoutOf(r: GitResult, ref: string): string {
  if (r.code !== 0) {
    throw new Error(`cannot read ${INDEPENDENCE_POLICY_PATH} at ${ref}: ${r.stderr.trim()}`);
  }
  return r.stdout;
}

const parseAt = (text: string, ref: string): IndependencePolicy =>
  parseIndependencePolicyYaml(text, `${ref}:${INDEPENDENCE_POLICY_PATH}`);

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
  const git = async (args: string[]): Promise<string> =>
    stdoutOf(await runner('git', args, { cwd, allowFailure: true }), ref);
  if (!(await git(listArgs(ref))).trim()) return { ...DEFAULT_INDEPENDENCE_POLICY };
  return parseAt(await git(showArgs(ref)), ref);
}

/** {@link loadIndependencePolicyAt} for a caller with a synchronous git runner. */
export function loadIndependencePolicyAtSync(
  git: (args: string[]) => GitResult,
  ref: string,
): IndependencePolicy {
  if (!stdoutOf(git(listArgs(ref)), ref).trim()) return { ...DEFAULT_INDEPENDENCE_POLICY };
  return parseAt(stdoutOf(git(showArgs(ref)), ref), ref);
}

/**
 * AISDLC-1933.1: the tier required at `ref` for a local reader. Null when the policy cannot be
 * read or parsed: no record then counts as a review.
 */
export async function requiredTierAt(
  runner: Runner,
  cwd: string,
  ref: string,
): Promise<IndependenceTier | null> {
  try {
    return (await loadIndependencePolicyAt(runner, cwd, ref)).requiredTier;
  } catch {
    return null;
  }
}

/** Whether `actual` satisfies `required`. A tier outside the three known ones satisfies nothing. */
export function meetsTier(actual: string, required: IndependenceTier | null): boolean {
  if (required === null) return false;
  const order: Record<string, number | undefined> = INDEPENDENCE_TIER_ORDER;
  return (order[actual] ?? -1) >= (order[required] ?? Number.POSITIVE_INFINITY);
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
  for (const rawLine of yaml.split(/\r?\n/)) {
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
