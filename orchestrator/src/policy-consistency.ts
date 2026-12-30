/**
 * Bounded policy consistency check (RFC-0062 OQ-6, DEC-0390). No SAT or SMT dependency.
 *
 * Pairwise, per AutonomyPolicy level: each allowed glob (permissions.read/write) against
 * each blocked glob (guardrails.blockedPaths).
 *   - contradiction: both globs match the same paths.
 *   - shadowed: every path the allow matches is also blocked, so the allow has no effect.
 * A broad allow with a narrower block is a normal exception and is not reported.
 *
 * Globs follow the reference authorization semantics: `*` stays inside one path segment,
 * `**` crosses segments, everything else is literal.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ConsistencyFinding {
  kind: 'contradiction' | 'shadowed';
  /** The allowing rule, then the blocking rule. */
  ruleIds: [string, string];
  witness: { path: string };
  message: string;
}

const tokenize = (glob: string): string[] => glob.match(/\*\*|[\s\S]/g) ?? [];
const isWildcard = (token: string): boolean => token === '*' || token === '**';

/** Positions reachable without consuming input (a wildcard may match nothing). */
function close(tokens: string[], positions: Iterable<number>): number[] {
  const out = new Set<number>();
  for (let p of positions) {
    out.add(p);
    while (p < tokens.length && isWildcard(tokens[p]!)) out.add(++p);
  }
  return [...out].sort((a, b) => a - b);
}

function step(tokens: string[], positions: number[], char: string): number[] {
  const next: number[] = [];
  for (const p of positions) {
    const t = tokens[p];
    if (t === '**' || (t === '*' && char !== '/')) next.push(p);
    else if (t === char && !isWildcard(t)) next.push(p + 1);
  }
  return close(tokens, next);
}

/** True when every path matched by `inner` is also matched by `outer`. */
export function globCovers(outer: string, inner: string): boolean {
  const a = tokenize(inner);
  const b = tokenize(outer);
  // Every literal of either glob, the separator, and one character neither glob names.
  const alphabet = new Set([...a, ...b].filter((t) => !isWildcard(t)));
  alphabet.add('/').add('\u0000');

  const seen = new Set<string>();
  const queue: Array<[number[], number[]]> = [[close(a, [0]), close(b, [0])]];
  for (const [pa, pb] of queue) {
    if (pa.includes(a.length) && !pb.includes(b.length)) return false;
    for (const char of alphabet) {
      const na = step(a, pa, char);
      if (na.length === 0) continue;
      const nb = step(b, pb, char);
      const key = `${na.join()}|${nb.join()}`;
      if (!seen.has(key)) {
        seen.add(key);
        queue.push([na, nb]);
      }
    }
  }
  return true;
}

const witnessPath = (glob: string): string => glob.replace(/\*\*/g, 'x/x').replace(/\*/g, 'x');

interface AutonomyLevel {
  level: number;
  permissions: { read: string[]; write: string[] };
  guardrails: { blockedPaths?: string[] };
}

/** Check a schema-valid AutonomyPolicy document. */
export function checkPolicyConsistency(doc: unknown): ConsistencyFinding[] {
  const { levels } = (doc as { spec: { levels: AutonomyLevel[] } }).spec;
  const findings: ConsistencyFinding[] = [];
  for (const { level, permissions, guardrails } of levels) {
    for (const op of ['read', 'write'] as const) {
      permissions[op].forEach((allow, ai) => {
        (guardrails.blockedPaths ?? []).forEach((block, bi) => {
          if (!globCovers(block, allow)) return;
          const kind = globCovers(allow, block) ? 'contradiction' : 'shadowed';
          const allowId = `levels[${level}].permissions.${op}[${ai}]`;
          const blockId = `levels[${level}].guardrails.blockedPaths[${bi}]`;
          const path = witnessPath(allow);
          const what =
            kind === 'contradiction'
              ? `Contradicting rules: ${allowId} ("${allow}") is also blocked by ${blockId} ("${block}")`
              : `Shadowed rule: ${allowId} ("${allow}") is wholly covered by ${blockId} ("${block}")`;
          findings.push({
            kind,
            ruleIds: [allowId, blockId],
            witness: { path },
            message: `${what}; witness path "${path}"`,
          });
        });
      });
    }
  }
  return findings;
}

/**
 * Write the findings to `<projectDir>/compliance/policy-consistency/<name>.json`.
 * Returns the file path.
 */
export function writeConsistencyArtefact(
  projectDir: string,
  name: string,
  findings: ConsistencyFinding[],
): string {
  const dir = join(projectDir, 'compliance', 'policy-consistency');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.json`);
  writeFileSync(file, JSON.stringify({ findings }, null, 2) + '\n');
  return file;
}
