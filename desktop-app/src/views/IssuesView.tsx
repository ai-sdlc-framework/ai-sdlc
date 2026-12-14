import { useState, useSyncExternalStore } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import {
  Button,
  ButtonGroup,
  Card,
  CardRow,
  EmptyState,
  List,
  ListRow,
  Notice,
  RowId,
  RowMeta,
  StateBadge,
  StatusBadge,
  type Status,
} from '../design/index.js';
import { cssWidth, subscribeZoom } from '../zoom.js';
import { SafeText } from './SafeText.js';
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

/** The board stacks its columns when the window is narrower than this many CSS pixels. */
export const STACK_BELOW_CSS_PX = 1600;
/** The Done column shows its count and this many of the latest items. */
export const DONE_SHOWN = 5;

const subscribeSize = (l: () => void) => {
  window.addEventListener('resize', l);
  const off = subscribeZoom(l);
  return () => {
    window.removeEventListener('resize', l);
    off();
  };
};

/** True when the layout is narrower than the breakpoint, in CSS pixels at the current zoom. */
export function useStacked(): boolean {
  return useSyncExternalStore(subscribeSize, () => cssWidth() < STACK_BELOW_CSS_PX);
}

function ItemLine({ item }: { item: Item }) {
  // A board item is short, so its line is open; the toggle hides it.
  const [open, setOpen] = useState(true);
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
  const hasDetail = bits.length > 0;
  return (
    <ListRow detail={hasDetail && open && <SafeText text={bits.join(' | ')} />}>
      <RowId>{item.taskId}</RowId>
      {hasDetail && (
        <Button variant="ghost" data-nav aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Show'} {item.taskId}
        </Button>
      )}
    </ListRow>
  );
}

function Board({ api, project }: ViewProps) {
  const version = useRefreshOn(api, project, ['board', 'orchestrator']);
  const stacked = useStacked();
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
  return (
    <LoadedBody loaded={loaded} what="the board">
      {({ queued, inflight, done, failed, heldPrs }) => {
        const heldItems = queued.items.filter((i) => i.held);
        const doneLatest = [...done.items]
          .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
          .slice(0, DONE_SHOWN);
        const columns: {
          name: string;
          status: Status;
          count: number;
          items: Item[];
          extra?: string[];
          note?: string;
        }[] = [
          { name: 'Failed', status: 'failed', count: failed.total, items: failed.items },
          {
            name: 'Held',
            status: 'held',
            count: heldItems.length + heldPrs.total,
            items: heldItems,
            extra: heldPrs.items.map((h) => `PR #${h.pr} (${h.state}), held until ${h.holdUntil}`),
          },
          { name: 'In flight', status: 'running', count: inflight.total, items: inflight.items },
          {
            name: 'Queued',
            status: 'waiting',
            count: queued.total - heldItems.length,
            items: queued.items.filter((i) => !i.held),
          },
          {
            name: 'Done',
            status: 'done',
            count: done.total,
            items: doneLatest,
            note: `Done is collapsed to its count and the last ${DONE_SHOWN}.`,
          },
        ];
        return (
          <CardRow aria-label="Board columns" stacked={stacked}>
            {columns.map((c) => {
              const shown = c.items.length + (c.extra?.length ?? 0);
              const cut = c.count > shown;
              return (
                <Card
                  key={c.name}
                  aria-label={c.name}
                  title={
                    <StatusBadge status={c.status}>
                      {c.name} ({c.count})
                    </StatusBadge>
                  }
                >
                  {c.count === 0 ? (
                    <EmptyState>Nothing here.</EmptyState>
                  ) : shown === 0 ? (
                    <EmptyState>{c.count} items.</EmptyState>
                  ) : (
                    <List>
                      {c.items.map((item) => (
                        <ItemLine key={item.taskId} item={item} />
                      ))}
                      {c.extra?.map((t) => (
                        <ListRow key={t}>{t}</ListRow>
                      ))}
                    </List>
                  )}
                  {cut && (
                    <Notice data-testid={`cut-${c.name}`}>
                      {c.note ?? 'The column is cut.'} {shown} of {c.count} are shown.
                    </Notice>
                  )}
                </Card>
              );
            })}
          </CardRow>
        );
      }}
    </LoadedBody>
  );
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
                      <RowId>{t.id}</RowId>
                      <span>{t.title}</span>
                      <RowMeta>{t.priority}</RowMeta>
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
      <ButtonGroup label="Issues view">
        {(['board', 'tasks'] as const).map((t) => (
          <Button key={t} variant="ghost" aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t === 'board' ? 'Board' : 'Backlog tasks by state'}
          </Button>
        ))}
      </ButtonGroup>
      {tab === 'board' ? (
        <Board {...props} />
      ) : (
        <>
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
          <Tasks key={state} {...props} state={state} />
        </>
      )}
    </div>
  );
}
