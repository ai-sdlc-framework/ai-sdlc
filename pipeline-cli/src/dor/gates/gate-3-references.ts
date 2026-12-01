/**
 * Gate 3 — Named-thing references resolve.
 *
 * Stage A (deterministic): extract every reference from the body using
 * `extractReferences()` and dispatch to the resolver registry. Any
 * reference that fails to resolve fails the gate.
 *
 * Stage B (Phase 2b) handles the bare-reference-without-link case
 * ("Like the dashboard PR" with no URL) — Stage A can only check refs
 * that are syntactically present.
 *
 * The gate is **skip** when there are zero references in the body
 * (vacuous pass). The orchestrator records that as `verdict: 'pass'`
 * with confidence 'medium' so Stage B can still flag the bare-reference
 * case.
 *
 * RFC-0011 §4.4 — gate 3 row + §13 Q2 resolver registry.
 */

import { defaultRunner } from '../../runtime/exec.js';
import { taskIdSource } from '../task-prefix.js';
import { classifyUrl, extractReferences, resolveReference } from '../resolvers/index.js';
import type { GateEvaluation, IssueInput, Reference, ResolverOpts, Resolver } from '../types.js';

export interface Gate3Opts {
  /** Project root passed to resolvers. Defaults to `input.workDir`. */
  workDir?: string;
  runner?: typeof defaultRunner;
  fetchImpl?: typeof fetch;
  /** Custom resolver list (tests inject a no-network registry). */
  resolvers?: Resolver[];
  /** Per-reference timeout in ms. */
  timeoutMs?: number;
  /**
   * AISDLC-879: task ids (`AISDLC-N`) whose file exists only in another open
   * `ai-sdlc/file-*` PR, mapped to a label naming that PR (e.g. `PR #12`).
   * An unresolved reference found here is `pending`, not a failure.
   */
  pendingRefs?: Record<string, string>;
}

function classifyExplicit(raw: string): Reference['kind'] {
  return /^https?:\/\//i.test(raw.trim()) ? classifyUrl(raw.trim()) : 'file-existence';
}

function normalizeCreate(raw: string): string {
  return raw.trim().replace(/^\.\//, '');
}

export async function evaluateGate3(
  input: IssueInput,
  opts: Gate3Opts = {},
): Promise<GateEvaluation> {
  const explicit = input.references ?? [];
  // Strip AC checklist numbering (`- [ ] #N`) before extraction so AC IDs
  // aren't mistaken for GitHub issue refs.
  const bodyForExtraction = input.body.replace(/^(\s*-\s+\[(?: |x|X)\]\s+)#\d+(\s)/gm, '$1$2');
  const extracted = extractReferences(bodyForExtraction);
  // Promote explicit string references to file-existence by default —
  // ingress shims pass project-root-relative paths. A web address is
  // classified as a URL instead (AISDLC-1390), so it is checked over HTTP.
  const explicitRefs = explicit.map((raw) => ({ raw, kind: classifyExplicit(raw) }));
  const allRefs = [...explicitRefs, ...extracted];

  if (
    allRefs.length === 0 ||
    allRefs.every((r) =>
      (input.creates ?? []).map(normalizeCreate).includes(normalizeCreate(r.raw)),
    )
  ) {
    return {
      gateId: 3,
      verdict: 'pass',
      severity: 'block',
      stage: 'A',
      confidence: 'medium',
    };
  }

  const workDir = opts.workDir ?? input.workDir ?? process.cwd();
  const resolverOpts: ResolverOpts = {
    workDir,
    runner: opts.runner,
    fetchImpl: opts.fetchImpl,
    timeoutMs: opts.timeoutMs,
  };

  const taskIdRe = new RegExp(`^${taskIdSource(workDir)}$`, 'i');
  const failures: Array<{ raw: string; reason: string | undefined }> = [];
  const pending: Array<{ ref: string; where: string }> = [];
  const unverified: Array<{ ref: string; status: string }> = [];
  const pendingMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts.pendingRefs ?? {})) pendingMap[k.toUpperCase()] = v;
  const creates = new Set((input.creates ?? []).map(normalizeCreate));
  for (const ref of allRefs) {
    // AISDLC-1148: a declared deliverable need not exist yet.
    if (creates.has(normalizeCreate(ref.raw))) continue;
    const result = await resolveReference(ref, resolverOpts, opts.resolvers);
    const raw = ref.raw.trim();
    const where = taskIdRe.test(raw) ? pendingMap[raw.toUpperCase()] : undefined;
    if (!result.resolved && where !== undefined) {
      pending.push({ ref: raw, where });
    } else if (!result.resolved) {
      failures.push({ raw: ref.raw, reason: result.reason });
    } else if (result.unverified) {
      unverified.push({ ref: raw, status: result.reason ?? 'unverified' });
    }
  }

  if (failures.length === 0) {
    const notes: string[] = [];
    if (pending.length > 0) {
      notes.push(`pending: ${pending.map((p) => `${p.ref} (${p.where})`).join(', ')}.`);
    }
    if (unverified.length > 0) {
      notes.push(`unverified: ${unverified.map((u) => `${u.ref} (${u.status})`).join(', ')}.`);
    }
    return {
      gateId: 3,
      verdict: 'pass',
      severity: 'block',
      stage: 'A',
      confidence: 'high',
      ...(pending.length > 0 ? { pending } : {}),
      ...(unverified.length > 0 ? { unverified } : {}),
      ...(notes.length > 0 ? { finding: notes.join(' ') } : {}),
    };
  }

  const sample = failures
    .slice(0, 5)
    .map((f) => (f.reason ? `${f.raw} (${f.reason})` : f.raw))
    .join('; ');
  return {
    gateId: 3,
    verdict: 'fail',
    severity: 'block',
    stage: 'A',
    confidence: 'high',
    finding: `${failures.length} reference(s) failed to resolve: ${sample}.`,
    clarificationQuestion:
      'Each named-thing reference (file path, RFC ID, GitHub issue, URL) must resolve. Fix or remove the broken references above.',
  };
}
