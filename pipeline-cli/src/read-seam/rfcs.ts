/**
 * RFC registry read seam (RFC-0066 section 1, AISDLC-1556), published as
 * `@ai-sdlc/pipeline-cli/rfcs`. Read-only; takes the project root explicitly.
 *
 * @module read-seam/rfcs
 */
import { readFileSync } from 'node:fs';
import { buildRfcIndex, resolveRfcDir } from '../cli/rfc.js';
import { findOqEntries, findUnresolvedOqEntries } from '../dor/upstream-oq-gate.js';
import { readBacklogTasks } from '../backlog/reader.js';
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

/** The number of an RFC id; the template (`RFC-NNNN`) has none and sorts last. */
const rfcNumber = (id: string): number => Number(/\d+/.exec(id)?.[0] ?? -1);

/** One page of the RFC registry: plans with open questions first, then newest first. */
export function listRfcs(projectRoot: string, page: PageRequest = {}): Page<RfcSummary> {
  const sorted = summaries(projectRoot).sort(
    (a, b) =>
      Number(b.openQuestions > 0) - Number(a.openQuestions > 0) ||
      rfcNumber(b.id) - rfcNumber(a.id),
  );
  const p = paginate(sorted, page);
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

/** Bounds of the plan detail (AISDLC-1608). */
export const MAX_DETAIL_QUESTIONS = 50;
export const MAX_DETAIL_TASKS = 200;
export const MAX_SUMMARY_CHARS = 600;

export interface RfcQuestion {
  id: string;
  title: string;
  open: boolean;
}

export interface RfcTask {
  id: string;
  title: string;
  status: string;
  landed: boolean;
}

export type RfcDetailResult =
  | {
      ok: true;
      id: string;
      title: string;
      lifecycle: string;
      summary: string;
      questions: RfcQuestion[];
      questionTotal: number;
      tasks: RfcTask[];
      taskTotal: number;
      landedCount: number;
    }
  | { ok: false; error: 'not-found'; id: string };

/** The first paragraph of the Summary section (or of the text after the title). */
export function rfcSummaryText(content: string): string {
  const lines = content.split('\n');
  let start = lines.findIndex((l) => /^#{2,3}\s+(?:\d+\.\s+)?Summary\s*$/i.test(l));
  start = start >= 0 ? start + 1 : lines.findIndex((l) => /^#\s/.test(l)) + 1;
  const para: string[] = [];
  for (const l of lines.slice(start)) {
    if (/^#{1,6}\s/.test(l)) break;
    if (l.trim() === '' || /^---\s*$/.test(l)) {
      if (para.length) break;
      continue;
    }
    para.push(l.trim());
  }
  return para.join(' ').slice(0, MAX_SUMMARY_CHARS);
}

/** Whether a task names the RFC by its `rfc-NNNN` label or a `references:` entry. */
export function taskLinksRfc(
  task: { labels: string[]; extras: Record<string, unknown> },
  rfcId: string,
): boolean {
  const id = rfcId.toLowerCase();
  if (task.labels.some((l) => l.trim().toLowerCase() === id)) return true;
  const refs = task.extras.references;
  if (!Array.isArray(refs)) return false;
  const re = new RegExp(`(^|[^a-z0-9])${id}(?![0-9])`, 'i');
  return refs.some((r) => typeof r === 'string' && re.test(r));
}

/** One RFC's stage, summary, questions and linked tasks, each list bounded. */
export function rfcDetail(projectRoot: string, id: string): RfcDetailResult {
  const want = id.trim().toUpperCase();
  const hit = summaries(projectRoot).find((s) => s.id.toUpperCase() === want);
  if (!hit) return { ok: false, error: 'not-found', id };
  let content = '';
  try {
    content = readFileSync(hit.filePath, 'utf-8');
  } catch {
    /* unreadable: empty summary and questions */
  }
  const oqs = findOqEntries(content);
  const linked = readBacklogTasks({ workDir: projectRoot }).tasks.filter((t) =>
    taskLinksRfc(t, hit.id),
  );
  const tasks = linked.map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    landed: t.fileLocation === 'completed' || /^done$/i.test(t.status),
  }));
  return {
    ok: true,
    id: hit.id,
    title: hit.title,
    lifecycle: hit.lifecycle,
    summary: rfcSummaryText(content),
    questions: oqs.slice(0, MAX_DETAIL_QUESTIONS).map((q, i) => ({
      id: q.text.match(/\b(OQ-\d+|Q\d+)\b/i)?.[1]?.toUpperCase() ?? `Q${i + 1}`,
      title: q.text
        .replace(/^#{1,6}\s+/, '')
        .replace(/\*\*/g, '')
        .replace(/^(?:\d+\.\s*)?(?:OQ-\d+|Q\d+)?[\s\-—:]*/i, '')
        .trim()
        .slice(0, 200),
      open: !q.resolved,
    })),
    questionTotal: oqs.length,
    tasks: tasks.slice(0, MAX_DETAIL_TASKS),
    taskTotal: tasks.length,
    landedCount: tasks.filter((t) => t.landed).length,
  };
}
