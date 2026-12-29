import { useEffect, useRef, useState } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import {
  Button,
  ButtonGroup,
  Card,
  EmptyState,
  List,
  ListRow,
  StateBadge,
  statusOf,
} from '../design/index.js';
import { ageOf } from '../age.js';
import { now as clock } from '../clock.js';
import { heldPrFocusId } from '../home/notices.js';
import { DetailBack, HeaderActions } from '../nav.js';
import styles from './Board.module.css';
import { HeldPrDetail } from './DrillDown.js';
import { SafeText } from './SafeText.js';
import { IdColumn, rowName, TaskRowBody, type RowDot } from './TaskRow.js';
import { TaskDetail } from './TaskDetail.js';
import {
  LoadedBody,
  PAGE_SIZE,
  PagedBody,
  useLoaded,
  usePaged,
  useRefreshOn,
  type ViewProps,
} from './use-view.js';

type Item = CallResponse<'hierarchy.boardItems'>['items'][number];

/** Done recently: landed within this many hours, at most {@link DONE_SHOWN} items. */
export const DONE_WINDOW_HOURS = 24;
export const DONE_SHOWN = 10;

type PrState = NonNullable<Item['prState']>;
const PR_WORDS: Record<PrState, string> = {
  'checks-running': 'checks running',
  'checks-failing': 'checks failing',
  'checks-green': 'checks green',
  armed: 'armed',
  merged: 'merged',
};

/** The PR state in the stated wording; `no PR` when the item names none. */
export function prText(item: Pick<Item, 'prNumber' | 'prState' | 'prUrl'>): string {
  if (item.prNumber === undefined) return item.prUrl ? 'PR' : 'no PR';
  return item.prState ? `#${item.prNumber} ${PR_WORDS[item.prState]}` : `#${item.prNumber}`;
}

type Group = 'queued' | 'held' | 'inflight' | 'failed' | 'done';
const BADGES: Record<Group, { dot: RowDot; word: string }> = {
  queued: { dot: 'queued', word: 'queued' },
  held: { dot: 'held', word: 'held' },
  inflight: { dot: 'running', word: 'in flight' },
  failed: { dot: 'failed', word: 'failed' },
  done: { dot: 'done', word: 'done' },
};

function detailText(item: Item): string {
  const bits: string[] = [];
  if (item.title) bits.push(item.title);
  if (item.executor) bits.push(`executor ${item.executor}`);
  if (item.held) {
    const waits = item.waitsOn?.length ? `, waits on ${item.waitsOn.join(', ')}` : '';
    bits.push(`held: ${item.heldReason ?? 'not claimable'}${waits}`);
  }
  if (item.outcome) bits.push(`outcome ${item.outcome}`);
  if (item.notes) bits.push(`notes: ${item.notes}`);
  if (item.prUrl) bits.push(item.prUrl);
  return bits.join(' | ');
}

/** Why a held row is held, in a few words, for the muted note beside the badges. */
function heldNote(item: Item): string | undefined {
  if (!item.held) return undefined;
  if (item.waitsOn?.length) return `waits on ${item.waitsOn.join(', ')}`;
  return item.heldReason;
}

function ItemRow({
  item,
  group,
  selected,
  onSelect,
}: {
  item: Item;
  group: Group;
  selected: boolean;
  onSelect: () => void;
}) {
  const badge = BADGES[group];
  const age = ageOf(item.since ?? item.completedAt);
  return (
    <ListRow selected={selected}>
      <button
        type="button"
        data-nav
        className={styles.rowButton}
        aria-pressed={selected}
        aria-label={rowName(item.taskId, item.title)}
        title={rowName(item.taskId, item.title)}
        onClick={onSelect}
      >
        <TaskRowBody
          id={item.taskId}
          {...(item.title ? { title: item.title } : {})}
          dot={badge.dot}
          dotLabel={badge.word}
          {...(heldNote(item) ? { note: heldNote(item)! } : {})}
          pr={prText(item)}
          prFailed={item.prState === 'checks-failing'}
          age={age}
        />
      </button>
    </ListRow>
  );
}

function Board({ api, project, focusId }: ViewProps) {
  const version = useRefreshOn(api, project, ['board', 'orchestrator']);
  const [selected, setSelected] = useState<string | null>(focusId ?? null);
  const loaded = useLoaded(async () => {
    const page = (state: 'queued' | 'inflight' | 'done' | 'failed') =>
      api.call('hierarchy.boardItems', { state, limit: PAGE_SIZE }, project);
    const [queued, inflight, done, failed, heldPrs] = await Promise.all([
      page('queued'),
      page('inflight'),
      page('done'),
      page('failed'),
      api.call('hierarchy.heldPrs', { limit: PAGE_SIZE }, project),
    ]);
    return { queued, inflight, done, failed, heldPrs };
  }, [api, project, version]);
  // Where the detail is stacked under the board, a choice brings it into view.
  const detail = useRef<HTMLElement>(null);
  const [picks, setPicks] = useState(0);
  const select = (id: string) => {
    setSelected(id);
    setPicks((n) => n + 1);
  };
  useEffect(() => {
    const el = detail.current;
    if (!el || !(picks > 0 || focusId)) return;
    const { top } = el.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight / 2) el.scrollIntoView?.({ block: 'start' });
  }, [picks, focusId, loaded.kind]);
  return (
    <LoadedBody loaded={loaded} what="the board">
      {({ queued, inflight, done, failed, heldPrs }) => {
        const nowMs = clock().getTime();
        const delivered = (i: Item) => i.prState !== undefined && i.prState !== 'merged';
        const recent = (i: Item) => {
          const t = Date.parse(i.completedAt ?? '');
          return !Number.isNaN(t) && nowMs - t <= DONE_WINDOW_HOURS * 3600_000;
        };
        const heldItems = queued.items.filter((i) => i.held);
        const doneRecently = done.items
          .filter((i) => !delivered(i) && recent(i))
          .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
          .slice(0, DONE_SHOWN);
        const groups: {
          group: Group;
          name: string;
          hint?: string;
          count: number;
          items: Item[];
          extra?: {
            key: string;
            pr: number;
            title: string;
            age: string | null;
            onSelect: () => void;
          }[];
        }[] = [
          {
            group: 'queued',
            name: 'Queued',
            count: queued.total - heldItems.length,
            items: queued.items.filter((i) => !i.held),
          },
          {
            group: 'held',
            name: 'Held',
            count: heldItems.length + heldPrs.total,
            items: heldItems,
            extra: heldPrs.items.map((h) => ({
              key: heldPrFocusId(h.pr),
              pr: h.pr,
              title: `Pull request #${h.pr} (${h.state}), held until ${h.holdUntil}`,
              age: ageOf(h.updatedAt),
              onSelect: () => select(heldPrFocusId(h.pr)),
            })),
          },
          {
            group: 'inflight',
            name: 'In flight',
            count: inflight.total + done.items.filter(delivered).length,
            items: [...inflight.items, ...done.items.filter(delivered)],
          },
          { group: 'failed', name: 'Failed', count: failed.total, items: failed.items },
          {
            group: 'done',
            name: 'Done recently',
            hint: `last ${DONE_WINDOW_HOURS} hours, up to ${DONE_SHOWN}`,
            count: doneRecently.length,
            items: doneRecently,
          },
        ];
        const all = groups.flatMap((g) => g.items);
        const ids = [
          ...all.map((i) => i.taskId),
          ...groups.flatMap((g) => g.extra?.map((t) => `#${t.pr}`) ?? []),
        ];
        const groupOf = (i: Item): Group =>
          groups.find((g) => g.items.includes(i))?.group ?? 'queued';
        const current = all.find((i) => i.taskId === selected);
        const heldPr = heldPrs.items.find((h) => heldPrFocusId(h.pr) === selected);
        // A failed or held item, or one opened from a notice the board does not list, gets the drill-down.
        const drillOf = () => {
          if (!current) return {};
          const group = groupOf(current);
          if (group === 'failed') return {};
          if (group === 'held')
            return { held: { reason: current.heldReason, waitsOn: current.waitsOn } };
          return undefined;
        };
        return (
          <div className={styles.split}>
            <IdColumn ids={ids} />
            <div className={styles.groups}>
              {groups.map((g) => (
                <Card
                  key={g.name}
                  aria-label={g.name}
                  title={
                    <>
                      {g.name} <span className={styles.count}>{g.count}</span>
                      {g.hint && <span className={styles.hint}>{g.hint}</span>}
                    </>
                  }
                >
                  {g.items.length + (g.extra?.length ?? 0) === 0 ? (
                    <EmptyState>{g.count === 0 ? 'None' : `${g.count} items.`}</EmptyState>
                  ) : (
                    <List>
                      {g.items.map((item) => (
                        <ItemRow
                          key={item.taskId}
                          item={item}
                          group={g.group}
                          selected={item.taskId === selected}
                          onSelect={() => select(item.taskId)}
                        />
                      ))}
                      {g.extra?.map((t) => (
                        <ListRow key={t.key} selected={t.key === selected}>
                          <button
                            type="button"
                            data-nav
                            className={styles.rowButton}
                            aria-pressed={t.key === selected}
                            onClick={t.onSelect}
                          >
                            <TaskRowBody
                              id={`#${t.pr}`}
                              subject={t.title}
                              title={t.title}
                              dot="held"
                              dotLabel="held"
                              age={t.age}
                            />
                          </button>
                        </ListRow>
                      ))}
                    </List>
                  )}
                </Card>
              ))}
            </div>
            <aside ref={detail} className={styles.detail} aria-label="Detail">
              <DetailBack />
              {heldPr ? (
                <Card title={`PR #${heldPr.pr}`}>
                  <HeldPrDetail pr={heldPr} />
                </Card>
              ) : selected ? (
                <Card title={selected}>
                  <TaskDetail
                    api={api}
                    project={project}
                    taskId={selected}
                    state={current ? BADGES[groupOf(current)].word : undefined}
                    age={current ? ageOf(current.since ?? current.completedAt) : null}
                    pr={current ? prText(current) : 'no PR'}
                    drill={drillOf()}
                  />
                  {current && <SafeText text={detailText(current) || 'No further detail.'} />}
                </Card>
              ) : (
                <EmptyState>
                  Select an item. A failed or held item opens its verdict, escalation, log tail and
                  session.
                </EmptyState>
              )}
            </aside>
          </div>
        );
      }}
    </LoadedBody>
  );
}

/** The dot of a Backlog list row: the state's colour, neutral for to do and unknown states. */
function statusDot(status: string): RowDot {
  const s = statusOf(status);
  return s === null || s === 'waiting' ? 'queued' : s;
}

function Tasks({ api, project, state }: ViewProps & { state: 'open' | 'completed' }) {
  const version = useRefreshOn(api, project, ['board']);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call('backlog.list', { state, cursor, limit: PAGE_SIZE }, project);
      if (r.error) throw new Error(r.error);
      return { items: r.items, next: r.cursor, total: r.total };
    },
    [api, project, state],
    version,
  );
  return (
    <PagedBody paged={paged} what="tasks" empty={`There are no ${state} tasks.`}>
      {(items) => {
        const byStatus = new Map<string, typeof items>();
        for (const t of items) byStatus.set(t.status, [...(byStatus.get(t.status) ?? []), t]);
        return (
          <div>
            <IdColumn ids={items.map((t) => t.id)} />
            {[...byStatus].map(([status, tasks]) => (
              <Card
                key={status}
                aria-label={`Tasks ${status}`}
                title={
                  <StateBadge word={status}>
                    {status} ({tasks.length})
                  </StateBadge>
                }
              >
                <List>
                  {tasks.map((t) => (
                    <ListRow key={t.id}>
                      <div
                        className={styles.staticRow}
                        aria-label={rowName(t.id, t.title)}
                        title={rowName(t.id, t.title)}
                        role="group"
                      >
                        <TaskRowBody
                          id={t.id}
                          title={t.title}
                          dot={statusDot(t.status)}
                          dotLabel={t.status}
                          {...(t.priority ? { note: t.priority } : {})}
                        />
                      </div>
                    </ListRow>
                  ))}
                </List>
              </Card>
            ))}
          </div>
        );
      }}
    </PagedBody>
  );
}

export function IssuesView(props: ViewProps) {
  const [tab, setTab] = useState<'board' | 'tasks'>('board');
  const [state, setState] = useState<'open' | 'completed'>('open');
  return (
    <div>
      <HeaderActions>
        <div className={styles.viewControls}>
          <ButtonGroup label="Issues view">
            {(['board', 'tasks'] as const).map((t) => (
              <Button key={t} variant="ghost" aria-pressed={tab === t} onClick={() => setTab(t)}>
                {t === 'board' ? 'Board' : 'Backlog tasks by state'}
              </Button>
            ))}
          </ButtonGroup>
          {tab === 'tasks' && (
            <ButtonGroup label="Task state">
              {(['open', 'completed'] as const).map((s) => (
                <Button
                  key={s}
                  variant="ghost"
                  aria-pressed={state === s}
                  onClick={() => setState(s)}
                >
                  {s}
                </Button>
              ))}
            </ButtonGroup>
          )}
        </div>
      </HeaderActions>
      {tab === 'board' ? <Board {...props} /> : <Tasks key={state} {...props} state={state} />}
    </div>
  );
}
