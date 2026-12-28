/**
 * The stage and next step of a plan (AISDLC-1842), derived from the plan's lifecycle, open
 * questions, linked tasks and the dispatch board files. Read-only.
 *
 * @module read-seam/plan-progress
 */
import path from 'node:path';
import type { BacklogTask } from '../backlog/reader.js';
import { listBoard, withoutBoardWrites, type GraphSource } from '../dispatch/board.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board-dir.js';
import { isRetired } from './plan-docs.js';

/** The stages a plan is counted in; `retired` plans are in none. */
export const COUNTED_STAGES = ['implemented', 'decide', 'building', 'no-tasks', 'close'] as const;
export type CountedStage = (typeof COUNTED_STAGES)[number];
export type PlanStage = 'retired' | CountedStage;

export type NextKind =
  | 'none'
  | 'answer-question'
  | 'failed-task'
  | 'running-task'
  | 'claim-task'
  | 'queue-task'
  | 'blocked-task'
  | 'sign-off'
  | 'file-tasks'
  | 'mark-implemented';

export interface NextStep {
  kind: NextKind;
  text: string;
  /** The task or question the step names. */
  id?: string;
}

export const MAX_NEXT_TEXT = 200;

/** A task's state for the next step; the order here is the order `building` picks in. */
const TASK_KINDS = [
  'failed-task',
  'running-task',
  'claim-task',
  'queue-task',
  'blocked-task',
] as const;
type TaskKind = (typeof TASK_KINDS)[number];

interface BoardTask {
  kind: TaskKind;
  detail?: string;
}

/** Board state by upper-case task id. */
export type BoardStates = ReadonlyMap<string, BoardTask>;

/** When a task is in several board folders, the lowest rank wins. */
const BOARD_RANK = { inflight: 0, queue: 1, blocked: 2, done: 3, failed: 4 } as const;

/** A dependency graph made of the tasks already read, so the board does not read them again. */
function graphOfTasks(tasks: BacklogTask[]): GraphSource {
  const nodes = new Map(
    tasks.map((t) => [
      t.id.toLowerCase(),
      { status: t.fileLocation === 'completed' ? 'completed' : 'open' },
    ]),
  );
  return () => ({ nodes }) as unknown as ReturnType<GraphSource>;
}

/** The board files of the project; empty when there is no readable board. */
export function readBoardStates(projectRoot: string, tasks: BacklogTask[]): BoardStates {
  const states = new Map<string, BoardTask>();
  try {
    const boardDir = path.join(path.resolve(projectRoot), DEFAULT_BOARD_DIR);
    const entries = withoutBoardWrites(() => listBoard(boardDir, undefined, graphOfTasks(tasks)));
    entries.sort((a, b) => BOARD_RANK[a.state] - BOARD_RANK[b.state]);
    for (const e of entries) {
      const id = e.taskId.toUpperCase();
      if (states.has(id)) continue;
      switch (e.state) {
        case 'inflight':
          states.set(id, { kind: 'running-task', detail: 'is running' });
          break;
        case 'done':
          states.set(id, { kind: 'running-task', detail: 'is waiting to land' });
          break;
        case 'failed':
          states.set(id, { kind: 'failed-task' });
          break;
        default:
          states.set(
            id,
            e.state === 'queue' && e.eligible !== false
              ? { kind: 'claim-task' }
              : { kind: 'blocked-task', detail: e.reason },
          );
      }
    }
  } catch {
    return new Map(); /* a broken board: every task counts as not queued */
  }
  return states;
}

export const isLanded = (t: BacklogTask): boolean =>
  t.fileLocation === 'completed' || /^done$/i.test(t.status);

/** The state of one unlanded task: the board's, else what the task file says. */
function taskState(task: BacklogTask, board: BoardStates): BoardTask {
  const onBoard = board.get(task.id.toUpperCase());
  if (onBoard) return onBoard;
  const reason = (task.extras.blocked as { reason?: unknown } | null | undefined)?.reason;
  if (typeof reason === 'string' && reason) return { kind: 'blocked-task', detail: reason };
  if (String(task.extras.dispatchable).toLowerCase() === 'false') {
    const why = task.extras.dispatchableReason;
    return {
      kind: 'blocked-task',
      detail: typeof why === 'string' && why ? why : 'not dispatchable',
    };
  }
  return { kind: 'queue-task' };
}

export interface PlanFacts {
  lifecycle: string;
  /** The first open question; absent when none is open. */
  question?: { id: string; title: string };
  /** The tasks linked to the plan. */
  tasks: BacklogTask[];
}

export interface PlanProgress {
  taskTotal: number;
  landedCount: number;
  stage: PlanStage;
  next: NextStep;
}

export interface DerivedPlan {
  progress: PlanProgress;
  /** An unlanded task failed, and the plan is neither retired nor implemented. */
  hasFailed: boolean;
}

function step(kind: NextKind, text: string, id?: string): NextStep {
  return { kind, text: text.slice(0, MAX_NEXT_TEXT), ...(id ? { id } : {}) };
}

function buildingStep(unlanded: { task: BacklogTask; state: BoardTask }[]): NextStep {
  const kind = TASK_KINDS.find((k) => unlanded.some((u) => u.state.kind === k))!;
  const { task, state } = unlanded.find((u) => u.state.kind === kind)!;
  const id = task.id;
  const text: Record<TaskKind, string> = {
    'failed-task': `Look at the failed task ${id}`,
    'running-task': `${id} ${state.detail}`,
    'claim-task': `${id} is ready to be claimed`,
    'queue-task': `Queue ${id}`,
    'blocked-task': `${id} is blocked: ${state.detail ?? 'no reason recorded'}`,
  };
  return step(kind, text[kind], id);
}

/** The stage (first match) and next step of one plan. */
export function derivePlan(facts: PlanFacts, board: BoardStates): DerivedPlan {
  const lifecycle = facts.lifecycle.trim();
  const unlanded = facts.tasks
    .filter((t) => !isLanded(t))
    .map((task) => ({ task, state: taskState(task, board) }));
  const signedOff = /^signed[\s_-]*off$/i.test(lifecycle);
  let stage: PlanStage;
  let next: NextStep;
  if (isRetired(lifecycle)) {
    stage = 'retired';
    next = step('none', 'Nothing to do');
  } else if (/^implemented$/i.test(lifecycle)) {
    stage = 'implemented';
    next = step('none', 'Nothing to do');
  } else if (facts.question) {
    stage = 'decide';
    const { id, title } = facts.question;
    next = step('answer-question', `Answer ${id}: ${title}`, id);
  } else if (unlanded.length > 0) {
    stage = 'building';
    next = buildingStep(unlanded);
  } else if (facts.tasks.length === 0) {
    stage = 'no-tasks';
    next = signedOff
      ? step('file-tasks', 'Link or file the tasks')
      : step('sign-off', 'Sign off the plan');
  } else {
    stage = 'close';
    next = signedOff
      ? step('mark-implemented', 'Mark the plan as implemented')
      : step('sign-off', 'Sign off the plan');
  }
  return {
    progress: {
      taskTotal: facts.tasks.length,
      landedCount: facts.tasks.length - unlanded.length,
      stage,
      next,
    },
    hasFailed:
      stage !== 'retired' &&
      stage !== 'implemented' &&
      unlanded.some((u) => u.state.kind === 'failed-task'),
  };
}
