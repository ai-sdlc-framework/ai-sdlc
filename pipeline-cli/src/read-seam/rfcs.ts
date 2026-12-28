/**
 * RFC registry read seam (RFC-0066 section 1, AISDLC-1556), published as
 * `@ai-sdlc/pipeline-cli/rfcs`. Read-only; takes the project root explicitly.
 *
 * @module read-seam/rfcs
 */
import { readFileSync } from 'node:fs';
import { buildRfcIndex, resolveRfcDir } from '../cli/rfc.js';
import { findOqEntries, type OqEntry } from '../dor/upstream-oq-gate.js';
import { readBacklogTasks, type BacklogTask } from '../backlog/reader.js';
import { paginate, textRange, type Page, type PageRequest, type RangeRequest } from './range.js';
import type { TextRange } from './range.js';
import {
  docGoalText,
  isRetired,
  readPlanDocs,
  resolvePlanDocsDir,
  taskLinksDoc,
} from './plan-docs.js';
import {
  COUNTED_STAGES,
  derivePlan,
  isLanded,
  readBoardStates,
  type CountedStage,
  type NextStep,
  type PlanProgress,
  type PlanStage,
} from './plan-progress.js';

export type { CountedStage, NextStep, PlanStage };

export interface RfcSummary {
  id: string;
  title: string;
  lifecycle: string;
  openQuestions: number;
}

export type RfcListItem = RfcSummary & PlanProgress;

export type RfcListResult = Page<RfcListItem> & {
  /** Plans per stage over the whole list; retired plans are not counted. */
  stages: Record<CountedStage, number>;
  /** The plan to look at next; null when none needs a step. */
  nextPlanId: string | null;
  /** Superseded and archived documents in the whole list; absent without `plans.docsDir`. */
  retired?: number;
};

export type RfcShowResult =
  | ({ ok: true; id: string; title: string; lifecycle: string } & TextRange)
  | { ok: false; error: 'not-found'; id: string };

type Plan = RfcSummary & {
  filePath: string;
  isDoc: boolean;
  question?: { id: string; title: string };
};

/** The id and title of a question line; `index` numbers a line that has no id. */
function questionLabel(q: OqEntry, index: number): { id: string; title: string } {
  return {
    id: q.text.match(/\b(OQ-\d+|Q\d+)\b/i)?.[1]?.toUpperCase() ?? `Q${index + 1}`,
    title: q.text
      .replace(/^#{1,6}\s+/, '')
      .replace(/\*\*/g, '')
      .replace(/^(?:\d+\.\s*)?(?:OQ-\d+|Q\d+)?[\s\-—:]*/i, '')
      .trim()
      .slice(0, 200),
  };
}

/** The open question count and the first open question; none when the file is unreadable. */
function openQuestionFacts(filePath: string): Pick<Plan, 'openQuestions' | 'question'> {
  let oqs: OqEntry[];
  try {
    oqs = findOqEntries(readFileSync(filePath, 'utf-8'));
  } catch {
    return { openQuestions: 0 };
  }
  const first = oqs.findIndex((q) => !q.resolved);
  return {
    openQuestions: oqs.filter((q) => !q.resolved).length,
    ...(first < 0 ? {} : { question: questionLabel(oqs[first]!, first) }),
  };
}

/** The id in the RFC template's frontmatter; the template is not a plan. */
const TEMPLATE_ID = 'RFC-NNNN';

/** The RFCs, then the documents of `plans.docsDir` when it is set. */
function summaries(projectRoot: string): Plan[] {
  const { rfcDir } = resolveRfcDir(projectRoot);
  const rfcs = buildRfcIndex({ rfcDir, decisions: [] })
    .filter((e) => e.rfcId !== TEMPLATE_ID)
    .map((e) => ({
      id: e.rfcId,
      title: e.title,
      lifecycle: e.lifecycle,
      ...openQuestionFacts(e.filePath),
      filePath: e.filePath,
      isDoc: false,
    }));
  const docs = readPlanDocs(projectRoot).map((d) => ({
    ...d,
    ...openQuestionFacts(d.filePath),
    isDoc: true,
  }));
  return [...rfcs, ...docs];
}

/** The number of a plan id; an id without one sorts last. */
const planNumber = (id: string): number => Number(/\d+/.exec(id)?.[0] ?? -1);

/** Reads the backlog and the board once; returns the derivation of any plan from them. */
function planDeriver(projectRoot: string) {
  const all = readBacklogTasks({ workDir: projectRoot }).tasks;
  const board = readBoardStates(projectRoot, all);
  return (p: Plan) => {
    const tasks: BacklogTask[] = all.filter((t) =>
      p.isDoc ? taskLinksDoc(t, p.id) : taskLinksRfc(t, p.id),
    );
    return { tasks, ...derivePlan({ ...p, tasks }, board) };
  };
}

const retired = (p: Plan): boolean => p.isDoc && isRetired(p.lifecycle);

/**
 * One page of the plans: superseded and archived documents last, then plans with open questions
 * first, then RFCs before documents, then newest first.
 */
export function listRfcs(projectRoot: string, page: PageRequest = {}): RfcListResult {
  const sorted = summaries(projectRoot).sort(
    (a, b) =>
      Number(retired(a)) - Number(retired(b)) ||
      Number(b.openQuestions > 0) - Number(a.openQuestions > 0) ||
      Number(a.isDoc) - Number(b.isDoc) ||
      planNumber(b.id) - planNumber(a.id),
  );
  const derive = planDeriver(projectRoot);
  const plans = sorted.map((plan) => ({ plan, ...derive(plan) }));
  const stages = Object.fromEntries(
    COUNTED_STAGES.map((stage) => [stage, plans.filter((p) => p.progress.stage === stage).length]),
  ) as Record<CountedStage, number>;
  const nextPlan =
    plans.find((p) => p.hasFailed) ??
    plans.find((p) => p.progress.stage === 'decide') ??
    plans.find((p) => ['claim-task', 'queue-task'].includes(p.progress.next.kind)) ??
    plans.find((p) => p.progress.stage === 'close');
  const p = paginate(plans, page);
  return {
    ...p,
    items: p.items.map(({ plan, progress }) => ({
      id: plan.id,
      title: plan.title,
      lifecycle: plan.lifecycle,
      openQuestions: plan.openQuestions,
      ...progress,
    })),
    stages,
    nextPlanId: nextPlan?.plan.id ?? null,
    ...(resolvePlanDocsDir(projectRoot) === null ? {} : { retired: sorted.filter(retired).length }),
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
      stage: PlanStage;
      next: NextStep;
      /** Documents only: the goal text, or null when there is no goal section. */
      goal?: string | null;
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
  const { tasks: linked, progress } = planDeriver(projectRoot)(hit);
  const tasks = linked.map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    landed: isLanded(t),
  }));
  return {
    ok: true,
    id: hit.id,
    title: hit.title,
    lifecycle: hit.lifecycle,
    summary: hit.isDoc ? '' : rfcSummaryText(content),
    ...(hit.isDoc ? { goal: docGoalText(content, MAX_SUMMARY_CHARS) } : {}),
    questions: oqs
      .slice(0, MAX_DETAIL_QUESTIONS)
      .map((q, i) => ({ ...questionLabel(q, i), open: !q.resolved })),
    questionTotal: oqs.length,
    tasks: tasks.slice(0, MAX_DETAIL_TASKS),
    taskTotal: progress.taskTotal,
    landedCount: progress.landedCount,
    stage: progress.stage,
    next: progress.next,
  };
}
