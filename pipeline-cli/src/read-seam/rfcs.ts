/**
 * RFC registry read seam (RFC-0066 section 1, AISDLC-1556), published as
 * `@ai-sdlc/pipeline-cli/rfcs`. Read-only; takes the project root explicitly.
 *
 * @module read-seam/rfcs
 */
import { readFileSync } from 'node:fs';
import { buildRfcIndex, resolveRfcDir } from '../cli/rfc.js';
import { findUnresolvedOqEntries } from '../dor/upstream-oq-gate.js';
import { paginate, textRange, type Page, type PageRequest, type RangeRequest } from './range.js';
import type { TextRange } from './range.js';

export interface RfcSummary {
  id: string;
  title: string;
  lifecycle: string;
  openQuestions: number;
}

export type RfcShowResult =
  | ({ ok: true; id: string; title: string; lifecycle: string } & TextRange)
  | { ok: false; error: 'not-found'; id: string };

function summaries(projectRoot: string): Array<RfcSummary & { filePath: string }> {
  const { rfcDir } = resolveRfcDir(projectRoot);
  return buildRfcIndex({ rfcDir, decisions: [] }).map((e) => {
    let openQuestions = 0;
    try {
      openQuestions = findUnresolvedOqEntries(readFileSync(e.filePath, 'utf-8')).length;
    } catch {
      /* unreadable: count stays 0 */
    }
    return {
      id: e.rfcId,
      title: e.title,
      lifecycle: e.lifecycle,
      openQuestions,
      filePath: e.filePath,
    };
  });
}

/** One page of the RFC registry. */
export function listRfcs(projectRoot: string, page: PageRequest = {}): Page<RfcSummary> {
  const p = paginate(summaries(projectRoot), page);
  return {
    ...p,
    items: p.items.map(({ filePath: _f, ...s }) => s),
  };
}

/** The text of one RFC by id, as a byte range no larger than the seam bound. */
export function showRfc(projectRoot: string, id: string, range: RangeRequest = {}): RfcShowResult {
  const want = id.trim().toUpperCase();
  const hit = summaries(projectRoot).find((s) => s.id.toUpperCase() === want);
  if (!hit) return { ok: false, error: 'not-found', id };
  let content: string;
  try {
    content = readFileSync(hit.filePath, 'utf-8');
  } catch {
    return { ok: false, error: 'not-found', id };
  }
  return {
    ok: true,
    id: hit.id,
    title: hit.title,
    lifecycle: hit.lifecycle,
    ...textRange(content, range),
  };
}
