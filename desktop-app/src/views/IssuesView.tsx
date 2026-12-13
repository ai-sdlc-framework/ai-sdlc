import { useState } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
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
    <li>
      <strong>{item.taskId}</strong>
      {bits.length > 0 && <SafeText text={bits.join(' | ')} />}
    </li>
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
        const columns: { name: string; count: number; items: Item[]; extra?: string[] }[] = [
          {
            name: 'Queued',
            count: queued.total - heldItems.length,
            items: queued.items.filter((i) => !i.held),
          },
          { name: 'In flight', count: inflight.total, items: inflight.items },
          {
            name: 'Held',
            count: heldItems.length + heldPrs.total,
            items: heldItems,
            extra: heldPrs.items.map((h) => `PR #${h.pr} (${h.state}), held until ${h.holdUntil}`),
          },
          { name: 'Failed', count: failed.total, items: failed.items },
          { name: 'Done', count: done.total, items: done.items },
        ];
        return (
          <div style={{ display: 'flex', gap: '1rem' }}>
            {columns.map((c) => (
              <section key={c.name} aria-label={c.name}>
                <h4>
                  {c.name} ({c.count})
                </h4>
                {c.count === 0 ? (
                  <p>Nothing here.</p>
                ) : c.items.length === 0 && !c.extra?.length ? (
                  <p>{c.count} items.</p>
                ) : (
                  <ul>
                    {c.items.map((item) => (
                      <ItemLine key={item.taskId} item={item} />
                    ))}
                    {c.extra?.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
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
              <section key={status} aria-label={`Tasks ${status}`}>
                <h4>
                  {status} ({tasks.length})
                </h4>
                <ul>
                  {tasks.map((t) => (
                    <li key={t.id}>
                      <strong>{t.id}</strong> {t.title} [{t.priority}]
                    </li>
                  ))}
                </ul>
              </section>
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
      <div role="group" aria-label="Task state">
        {(['open', 'completed'] as const).map((s) => (
          <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(s)}>
            {s}
          </button>
        ))}
      </div>
      <Tasks key={state} {...props} state={state} />
    </div>
  );
}
