/**
 * Path matching for eval cases (RFC-0055), and the one list of agent-shaping paths.
 *
 * @module evals/paths
 */

import { globToRegex } from '../pipeline/ast-gate.js';

/** Files whose change can alter agent behaviour. A change to one resets the quarantine count. */
export const AGENT_SHAPING_PATHS: readonly string[] = [
  'CLAUDE.md',
  'AGENTS.md',
  'ai-sdlc-plugin/agents/**',
  'ai-sdlc-plugin/commands/**',
  'ai-sdlc-plugin/hooks/**',
  'ai-sdlc-plugin/skills/**',
];

const clean = (p: string): string => p.replace(/^\.\//, '').replace(/\/+$/, '');

/** True when `file` equals the pattern, lies under it as a directory, or matches it as a glob. */
export function matchesPath(file: string, pattern: string): boolean {
  const f = clean(file);
  const p = clean(pattern);
  return f === p || f.startsWith(`${p}/`) || globToRegex(p).test(f);
}

export function isAgentShaping(file: string): boolean {
  return AGENT_SHAPING_PATHS.some((p) => matchesPath(file, p));
}
