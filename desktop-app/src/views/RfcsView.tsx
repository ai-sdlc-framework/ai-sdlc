import { useState } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import {
  Button,
  EmptyState,
  List,
  ListRow,
  RowId,
  StateBadge,
  StatusBadge,
  type Status,
} from '../design/index.js';
import styles from './Board.module.css';
import { useNavigate } from '../nav.js';
import { SafeText } from './SafeText.js';
import {
  PAGE_SIZE,
  PagedBody,
  TEXT_BYTES,
  offsetCursor,
  offsetOf,
  useLoaded,
  useRefreshOn,
  usePaged,
  type ViewProps,
} from './use-view.js';

/** The most plans one call returns (the read seam's `MAX_PAGE_LIMIT`). */
export const PLAN_LIMIT = 200;

/** The template is not an RFC. */
const isTemplate = (id: string, title: string) => /^RFC-NNNN\b/i.test(`${id} ${title}`.trim());

/** A Backlog.md document used as a plan (AISDLC-1801). */
const isDoc = (id: string) => /^doc-/i.test(id);

/** The text of one plan, a range at a time. */
function RfcText({ api, project, id }: ViewProps & { id: string }) {
  const version = useRefreshOn(api, project, ['board']);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'rfcs.show',
        { id, offset: offsetOf(cursor), maxBytes: TEXT_BYTES },
        project,
      );
      if (!r.ok) throw new Error(`${id} was not found`);
      return { items: [r.text], next: offsetCursor(r.nextOffset) };
    },
    [api, project, id],
    version,
  );
  return (
    <PagedBody
      paged={paged}
      what={id}
      empty={isDoc(id) ? 'This document has no text.' : 'This RFC has no text.'}
    >
      {(parts) => <SafeText text={parts.join('')} label={`Text of ${id}`} />}
    </PagedBody>
  );
}

/** The stage word of a raw lifecycle value; a value this map does not know is shown as it is. */
export function stageWord(lifecycle: string): string {
  const words: Record<string, string> = {
    'signed off': 'Signed off',
    'ready for review': 'In review',
  };
  return words[lifecycle.trim().toLowerCase()] ?? lifecycle;
}

type BoardItem = CallResponse<'hierarchy.boardItems'>['items'][number];

/** The chip of a task: landed, running, held with its reason, waits on, or queued. */
export function taskChip(
  task: { id: string; landed: boolean },
  board: BoardItem | undefined,
): { status: Status; text: string } {
  if (task.landed) return { status: 'done', text: 'landed' };
  if (board?.state === 'inflight') return { status: 'running', text: 'running' };
  if (board?.held) return { status: 'held', text: `held: ${board.heldReason ?? 'not claimable'}` };
  if (board?.waitsOn?.length)
    return { status: 'waiting', text: `waits on ${board.waitsOn.join(', ')}` };
  return { status: 'waiting', text: 'queued' };
}

/** The queued and in-flight board items by task id; a board that cannot be read joins nothing. */
async function boardById(api: ViewProps['api'], project: string) {
  const byId = new Map<string, BoardItem>();
  try {
    for (const state of ['queued', 'inflight'] as const) {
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
function PlanDetail({ api, project, id, title }: ViewProps & { id: string; title: string }) {
  const version = useRefreshOn(api, project, ['board']);
  const navigate = useNavigate();
  const [textOpen, setTextOpen] = useState(false);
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
    <section aria-label={`Plan ${id}`}>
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
                <Button
                  variant="ghost"
                  data-nav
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
                </Button>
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
      <details open={textOpen}>
        <summary
          onClick={(e) => {
            e.preventDefault();
            setTextOpen(!textOpen);
          }}
        >
          {isDoc(id) ? 'Read the full document' : 'Read the full RFC'}
        </summary>
        {textOpen && <RfcText api={api} project={project} id={id} />}
      </details>
    </section>
  );
}

export function RfcsView({ api, project, focusId }: ViewProps) {
  const version = useRefreshOn(api, project, ['board']);
  const [open, setOpen] = useState<string | null>(focusId ?? null);
  const [retired, setRetired] = useState(0);
  const paged = usePaged(
    async () => {
      const r = await api.call('rfcs.list', { limit: PLAN_LIMIT }, project);
      const items = r.items.filter((x) => !isTemplate(x.id, x.title));
      setRetired(r.retired ?? 0);
      return { items, next: null, total: r.total - (r.items.length - items.length) };
    },
    [api, project],
    version,
  );
  return (
    <PagedBody paged={paged} what="RFCs" empty="There are no RFCs." hideFigure>
      {(items) => {
        const current = items.find((r) => r.id === open);
        return (
          <div className={styles.split}>
            <section className={styles.groups} aria-label="Plan list">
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
              <List aria-label="RFCs">
                {items.map((r) => (
                  <ListRow key={r.id} selected={open === r.id}>
                    <button
                      type="button"
                      data-nav
                      className={styles.rowButton}
                      aria-pressed={open === r.id}
                      onClick={() => setOpen(r.id)}
                    >
                      <RowId>{r.id}</RowId>
                      <span className={styles.title}>{r.title}</span>
                      {r.openQuestions > 0 ? (
                        <StateBadge word="open">
                          {r.openQuestions} open {r.openQuestions === 1 ? 'question' : 'questions'}
                        </StateBadge>
                      ) : (
                        <StateBadge word={r.lifecycle} />
                      )}
                    </button>
                  </ListRow>
                ))}
              </List>
            </section>
            <aside className={styles.detail} aria-label="Plan detail">
              {current ? (
                <PlanDetail
                  key={current.id}
                  api={api}
                  project={project}
                  id={current.id}
                  title={current.title}
                />
              ) : open ? (
                <PlanDetail key={open} api={api} project={project} id={open} title={open} />
              ) : (
                <EmptyState>Select a plan to see its summary, open questions and tasks.</EmptyState>
              )}
            </aside>
          </div>
        );
      }}
    </PagedBody>
  );
}
