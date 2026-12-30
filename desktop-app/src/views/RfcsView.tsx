import { useLayoutEffect, useRef, useState } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import {
  Button,
  EmptyState,
  List,
  ListRow,
  RowId,
  Splitter,
  StateBadge,
  StatusBadge,
  useSplitWidth,
  type Status,
} from '../design/index.js';
import styles from './RfcsView.module.css';
import progress from './PlanProgress.module.css';
import { nextTone, PlanOverview, TaskBar, type StageKey, type Stages } from './PlanProgress.js';
import { useNavigate } from '../nav.js';
import { PlanReader } from './PlanReader.js';
import {
  PAGE_SIZE,
  PagedBody,
  useLoaded,
  useRefreshOn,
  usePaged,
  type ViewProps,
} from './use-view.js';

/** The most plans one call returns (the read seam's `MAX_PAGE_LIMIT`). */
export const PLAN_LIMIT = 200;

/** The list pane's width in rem; the values match the stylesheet's default and limits. */
const SPLIT = {
  storageKey: 'ai-sdlc.split.plans',
  property: '--split-list',
  defaultRem: 37.5,
  minRem: 15,
  restRem: 28.5,
};

/** The template is not an RFC. */
const isTemplate = (id: string, title: string) => /^RFC-NNNN\b/i.test(`${id} ${title}`.trim());

/** A Backlog.md document used as a plan (AISDLC-1801). */
const isDoc = (id: string) => /^doc-/i.test(id);

/** The stage word of a raw lifecycle value; a value this map does not know is shown as it is. */
export function stageWord(lifecycle: string): string {
  const words: Record<string, string> = {
    'signed off': 'Signed off',
    'ready for review': 'In review',
  };
  return words[lifecycle.trim().toLowerCase()] ?? lifecycle;
}

type BoardItem = CallResponse<'hierarchy.boardItems'>['items'][number];

/** The chip of a task: landed, running, failed, held with its reason, waits on, or queued. */
export function taskChip(
  task: { id: string; landed: boolean },
  board: BoardItem | undefined,
): { status: Status; text: string } {
  if (task.landed) return { status: 'done', text: 'landed' };
  if (board?.state === 'inflight') return { status: 'running', text: 'running' };
  if (board?.state === 'failed') return { status: 'failed', text: 'failed' };
  if (board?.held) return { status: 'held', text: `held: ${board.heldReason ?? 'not claimable'}` };
  if (board?.waitsOn?.length)
    return { status: 'waiting', text: `waits on ${board.waitsOn.join(', ')}` };
  return { status: 'waiting', text: 'queued' };
}

/**
 * The queued, failed and in-flight board items by task id; a later state wins, so a failed run
 * beats a queued item and a new run beats both. A board that cannot be read joins nothing.
 */
async function boardById(api: ViewProps['api'], project: string) {
  const byId = new Map<string, BoardItem>();
  try {
    for (const state of ['queued', 'failed', 'inflight'] as const) {
      const r = await api.call('hierarchy.boardItems', { state, limit: PAGE_SIZE }, project);
      for (const i of r.items) byId.set(i.taskId, i);
    }
  } catch {
    byId.clear();
  }
  return byId;
}

/** The goal line of a document, or that it has no goal section. */
function goalLine(goal: string | null): string {
  if (goal === null) return 'No goal section';
  return `Goal: ${goal || '(the section is empty)'}`;
}

/** Stage, landed count, summary, open questions and linked tasks of one plan (AISDLC-1608). */
function PlanDetail({
  api,
  project,
  id,
  title,
  onRead,
}: ViewProps & { id: string; title: string; onRead: (id: string, title: string) => void }) {
  const version = useRefreshOn(api, project, ['board']);
  const navigate = useNavigate();
  const loaded = useLoaded(async () => {
    const [detail, board] = await Promise.all([
      api.call('rfcs.detail', { id }, project),
      boardById(api, project),
    ]);
    return { detail, board };
  }, [api, project, id, version]);
  if (loaded.kind === 'loading') return <p role="status">Loading {id}</p>;
  if (loaded.kind === 'failed')
    return (
      <p role="status">
        Could not load {id}: {loaded.message}
      </p>
    );
  const { detail: d, board } = loaded.value;
  if (!d.ok) return <p role="status">{id} was not found</p>;
  const open = d.questions.filter((q) => q.open);
  return (
    <section aria-label={`Plan ${id}`} tabIndex={-1}>
      <div>
        <RowId>{d.id}</RowId> <StateBadge word={d.lifecycle} />
      </div>
      <h2>{d.title}</h2>
      <p>
        <span>{stageWord(d.lifecycle)}</span>
        {d.taskTotal > 0 && (
          <>
            {'  '}
            <span>
              {d.landedCount} of {d.taskTotal} tasks landed
            </span>
          </>
        )}
      </p>
      <TaskBar landed={d.landedCount} total={d.taskTotal} stage={d.stage} large />
      {d.next && (
        <div className={progress.nextBox}>
          <strong>Next step</strong>
          <p className={nextTone(d.next)}>{d.next.text}</p>
        </div>
      )}
      {d.summary && <p>{d.summary}</p>}
      {d.goal !== undefined && <p>{goalLine(d.goal)}</p>}
      {(!isDoc(d.id) || d.questions.length > 0) && <h3>Open questions</h3>}
      {isDoc(d.id) && d.questions.length === 0 ? null : open.length === 0 ? (
        <p>None. Every question is resolved.</p>
      ) : (
        <List aria-label="Open questions">
          {open.map((q) => (
            <ListRow key={q.id}>
              <RowId>{q.id}</RowId> <span>{q.title}</span> <StateBadge word="open" />
            </ListRow>
          ))}
        </List>
      )}
      <h3>Tasks</h3>
      {d.tasks.length === 0 ? (
        <p>
          {isDoc(d.id)
            ? 'No task links to this document.'
            : 'No tasks yet. They are filed once the open questions are resolved.'}
        </p>
      ) : (
        <List aria-label="Tasks">
          {d.tasks.map((t) => {
            const chip = taskChip(t, board.get(t.id));
            return (
              <ListRow key={t.id}>
                <button
                  type="button"
                  className={styles.taskRow}
                  data-nav
                  data-row={t.id}
                  title={`Open ${t.id} in Tasks`}
                  onClick={() =>
                    navigate(
                      { entry: 'Tasks', focusId: t.id },
                      { focusId: id, label: `${id} ${title}` },
                    )
                  }
                >
                  <RowId>{t.id}</RowId> <span>{t.title}</span>{' '}
                  <StatusBadge status={chip.status}>{chip.text}</StatusBadge>
                  <span aria-hidden="true"> ›</span>
                </button>
              </ListRow>
            );
          })}
        </List>
      )}
      {d.tasks.length < d.taskTotal && (
        <p>
          Showing {d.tasks.length} of {d.taskTotal} tasks.
        </p>
      )}
      <p>
        <Button onClick={() => onRead(d.id, d.title)}>Read the full plan</Button>
      </p>
    </section>
  );
}

export function RfcsView({ api, project, focusId }: ViewProps) {
  const version = useRefreshOn(api, project, ['board']);
  const [open, setOpen] = useState<string | null>(focusId ?? null);
  const [summary, setSummary] = useState<{
    retired: number;
    stages?: Stages;
    nextPlanId?: string | null;
  }>({ retired: 0 });
  const [filter, setFilter] = useState<StageKey | null>(null);
  const [reading, setReading] = useState<{ id: string; title: string } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const split = useSplitWidth(SPLIT);
  /** Where the list was when the reader opened. */
  const left = useRef<{ top: number; focus: HTMLElement | null } | null>(null);
  const scroller = () => list.current?.closest<HTMLElement>('[data-pane="list"]');
  const read = (id: string, title: string) => {
    left.current = {
      top: scroller()?.scrollTop ?? 0,
      focus: document.activeElement as HTMLElement | null,
    };
    setReading({ id, title });
  };
  useLayoutEffect(() => {
    const pane = scroller();
    if (reading) {
      if (pane) pane.scrollTop = 0;
    } else if (left.current) {
      if (pane) pane.scrollTop = left.current.top;
      left.current.focus?.focus({ preventScroll: true });
      left.current = null;
    }
  }, [reading]);
  const paged = usePaged(
    async () => {
      const r = await api.call('rfcs.list', { limit: PLAN_LIMIT }, project);
      const items = r.items.filter((x) => !isTemplate(x.id, x.title));
      setSummary({ retired: r.retired ?? 0, stages: r.stages, nextPlanId: r.nextPlanId });
      return { items, next: null, total: r.total - (r.items.length - items.length) };
    },
    [api, project],
    version,
  );
  return (
    <PagedBody paged={paged} what="RFCs" empty="There are no RFCs." hideFigure>
      {(items) => {
        const current = items.find((r) => r.id === open);
        const { retired, stages, nextPlanId } = summary;
        const shown = filter ? items.filter((r) => r.stage === filter) : items;
        const next = nextPlanId
          ? { id: nextPlanId, step: items.find((r) => r.id === nextPlanId)?.next }
          : null;
        return (
          <>
            {reading && (
              <PlanReader
                key={reading.id}
                api={api}
                project={project}
                id={reading.id}
                title={reading.title}
                onClose={() => setReading(null)}
              />
            )}
            {/* Kept while reading, so Back finds the same plan and rows. */}
            <div ref={list} hidden={reading !== null}>
              <div className={styles.split} ref={split.ref}>
                <section className={styles.list} aria-label="Plan list">
                  <h2>
                    Plans <span>{paged.total ?? items.length}</span>
                  </h2>
                  {(paged.total ?? 0) > items.length && (
                    <p role="status">
                      The list is cut: showing {items.length} of {paged.total} plans.
                    </p>
                  )}
                  {retired > 0 && (
                    <p>
                      {retired} superseded or archived {retired === 1 ? 'document' : 'documents'},
                      listed last.
                    </p>
                  )}
                  {stages && (
                    <PlanOverview
                      stages={stages}
                      filter={filter}
                      onFilter={setFilter}
                      next={next}
                      onOpen={setOpen}
                    />
                  )}
                  {filter && shown.length === 0 && <p role="status">No plan is in this stage.</p>}
                  <List aria-label="RFCs">
                    {shown.map((r) => (
                      <ListRow key={r.id} selected={open === r.id}>
                        <button
                          type="button"
                          data-nav
                          className={progress.planRow}
                          aria-pressed={open === r.id}
                          onClick={() => setOpen(r.id)}
                        >
                          <RowId>{r.id}</RowId>
                          <span className={progress.title}>{r.title}</span>
                          {r.taskTotal !== undefined && r.taskTotal > 0 && (
                            <>
                              <TaskBar
                                landed={r.landedCount ?? 0}
                                total={r.taskTotal}
                                stage={r.stage}
                              />
                              {/* The bar's name says the same numbers. */}
                              <span className={progress.count} aria-hidden="true">
                                {r.landedCount ?? 0}/{r.taskTotal}
                              </span>
                            </>
                          )}
                          {r.taskTotal === 0 && <span className={progress.count}>no tasks</span>}
                          {r.next && (
                            <span className={`${progress.step} ${nextTone(r.next) ?? ''}`}>
                              {r.next.text}
                            </span>
                          )}
                        </button>
                      </ListRow>
                    ))}
                  </List>
                </section>
                <Splitter label="Width of the plan list" split={split} />
                <aside className={styles.detail} aria-label="Plan detail">
                  {current ? (
                    <PlanDetail
                      key={current.id}
                      api={api}
                      project={project}
                      id={current.id}
                      title={current.title}
                      onRead={read}
                    />
                  ) : open ? (
                    <PlanDetail
                      key={open}
                      api={api}
                      project={project}
                      id={open}
                      title={open}
                      onRead={read}
                    />
                  ) : (
                    <EmptyState>
                      Select a plan to see its summary, open questions and tasks.
                    </EmptyState>
                  )}
                </aside>
              </div>
            </div>
          </>
        );
      }}
    </PagedBody>
  );
}
