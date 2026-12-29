/**
 * RFC-0030 §9 — deterministic SA resonance for a demand cluster (AISDLC-1858).
 *
 * Composes the existing SA layers against a compiled Soul DID: the Layer 1
 * scope gate and anti-pattern lists, then the Layer 2 BM25 domain relevance,
 * folded by `computeSa1` with all weight on the structural layer. No LLM and
 * no dep-parse sidecar.
 *
 * @module signal-ingestion/sa-resonance
 */

import { computeSa1 } from '../sa-scoring/composite.js';
import { tokenize, type CompiledDid } from '../sa-scoring/did-compiler.js';
import { checkScopeGate, detectAntiPatterns } from '../sa-scoring/layer1-deterministic.js';
import { computeDomainRelevance } from '../sa-scoring/layer2-structural.js';
import type { DemandCluster } from './clustering.js';

export function computeClusterSaResonance(cluster: DemandCluster, did: CompiledDid): number {
  const text = cluster.members.map((m) => m.signal.payload).join('\n');
  const scope = checkScopeGate(text, did);
  const { product } = detectAntiPatterns(text, did);
  const hits = [...scope.outOfScopeHits, ...product.hits];
  const core = hits.filter((h) => h.identityClass === 'core').length;
  // Each term counts once, so a large cluster does not score higher by repetition.
  const terms = [...new Set(tokenize(text))].join(' ');
  return computeSa1(
    {
      hardGated: scope.hardGated,
      coreViolationCount: core,
      evolvingViolationCount: hits.length - core,
      domainRelevance: computeDomainRelevance(terms, did.bm25Corpus).score,
      domainIntent: 0,
      subtleConflicts: [],
    },
    { wStructural: 1, wLlm: 0 },
  ).sa1;
}
