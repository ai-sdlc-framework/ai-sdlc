import { useState } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import {
  Button,
  ButtonGroup,
  Card,
  CardRow,
  EmptyState,
  List,
  ListRow,
  RowId,
  StatusBadge,
  statusOf,
  type Status,
} from '../design/index.js';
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

function ItemLine({ item }: { item: Item }) {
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
  return (
    <ListRow detail={bits.length > 0 && <SafeText text={bits.join(' | ')} />}>
      <RowId>{item.taskId}</RowId>
    </ListRow>
  );
}

function Board({ api, project }: ViewProps) {
  const version = useRefreshOn(api, project, ['board', 'orchestrator']);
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
        const columns: {
          name: string;
          status: Status;
          count: number;
          items: Item[];
          extra?: string[];
        }[] = [
          {
            name: 'Queued',
            status: 'waiting',
            count: queued.total - heldItems.length,
            items: queued.items.filter((i) => !i.held),
          },
          { name: 'In flight', status: 'running', count: inflight.total, items: inflight.items },
          {
            name: 'Held',
            status: 'held',
            count: heldItems.length + heldPrs.total,
            items: heldItems,
            extra: heldPrs.items.map((h) => `PR #${h.pr} (${h.state}), held until ${h.holdUntil}`),
          },
          { name: 'Failed', status: 'failed', count: failed.total, items: failed.items },
          { name: 'Done', status: 'done', count: done.total, items: done.items },
        ];
        return (
          <CardRow>
            {columns.map((c) => (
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
                ) : c.items.length === 0 && !c.extra?.length ? (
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
              </Card>
            ))}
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
    [api, project, state, version],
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
                  <StatusBadge status={statusOf(status) ?? 'waiting'}>
                    {status} ({tasks.length})
                  </StatusBadge>
                }
              >
                <List>
                  {tasks.map((t) => (
                    <ListRow key={t.id}>
                      <RowId>{t.id}</RowId>
                      <span>{t.title}</span>
                      <span>[{t.priority}]</span>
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
  const [state, setState] = useState<'open' | 'completed'>('open');
  return (
    <div>
      <h3>Board</h3>
      <Board {...props} />
      <h3>Backlog tasks by state</h3>
      <ButtonGroup label="Task state">
        {(['open', 'completed'] as const).map((s) => (
          <Button key={s} variant="ghost" aria-pressed={state === s} onClick={() => setState(s)}>
            {s}
          </Button>
        ))}
      </ButtonGroup>
      <Tasks key={state} {...props} state={state} />
    </div>
  );
}
