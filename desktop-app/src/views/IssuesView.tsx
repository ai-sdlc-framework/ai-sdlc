import { useState } from 'react';
import {
  LoadedBody,
  PAGE_SIZE,
  PagedBody,
  useLoaded,
  usePaged,
  useRefreshOn,
  type ViewProps,
} from './use-view.js';

function Board({ api, project }: ViewProps) {
  const version = useRefreshOn(api, project, ['board', 'orchestrator']);
  const loaded = useLoaded(async () => {
    const [counts, roster, held] = await Promise.all([
      api.call('hierarchy.boardCounts', {}, project),
      api.call('hierarchy.roster', { limit: PAGE_SIZE }, project),
      api.call('hierarchy.heldPrs', { limit: PAGE_SIZE }, project),
    ]);
    return { counts, roster, held };
  }, [api, project, version]);
  return (
    <LoadedBody loaded={loaded} what="the board">
      {({ counts, roster, held }) => {
        const inflight = roster.items.filter((s) => s.taskId !== undefined);
        const columns = [
          { name: 'Queued', count: counts.queued, items: [] as string[] },
          {
            name: 'In flight',
            count: counts.inflight,
            items: inflight.map((s) => `${s.taskId} (${s.name}, ${s.status})`),
          },
          {
            name: 'Held',
            count: held.total,
            items: held.items.map((h) => `PR #${h.pr} (${h.state}), held until ${h.holdUntil}`),
          },
          { name: 'Failed', count: counts.failed, items: [] as string[] },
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
                ) : c.items.length === 0 ? (
                  <p>{c.count} items.</p>
                ) : (
                  <ul>
                    {c.items.map((t, i) => (
                      <li key={i}>{t}</li>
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
