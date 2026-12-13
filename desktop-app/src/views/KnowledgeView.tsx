import { useState } from 'react';
import {
  LoadedBody,
  PAGE_SIZE,
  PagedBody,
  offsetCursor,
  offsetOf,
  useLoaded,
  usePaged,
  useRefreshOn,
  type ViewProps,
} from './use-view.js';

/** The graph call is always made with these bounds. */
export const GRAPH_DEPTH = 2;
export const GRAPH_MAX_NODES = 50;

function Related({ api, project, id, version }: ViewProps & { id: string; version: number }) {
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'knowledge.related',
        { id, offset: offsetOf(cursor), limit: PAGE_SIZE },
        project,
      );
      return { items: r.items, next: offsetCursor(r.nextOffset), total: r.total };
    },
    [api, project, id, version],
  );
  return (
    <PagedBody paged={paged} what="related entries" empty="This entry has no related entries.">
      {(items) => (
        <ul aria-label={`Related to ${id}`}>
          {items.map((r, i) => (
            <li key={`${r.id}-${i}`}>
              {r.id} ({r.type}, {r.direction === 'out' ? 'from' : 'to'} {r.from}, depth {r.depth})
            </li>
          ))}
        </ul>
      )}
    </PagedBody>
  );
}

function Graph({ api, project, id, version }: ViewProps & { id: string; version: number }) {
  const loaded = useLoaded(
    () =>
      api.call('knowledge.graph', { id, depth: GRAPH_DEPTH, maxNodes: GRAPH_MAX_NODES }, project),
    [api, project, id, version],
  );
  return (
    <LoadedBody loaded={loaded} what="the graph">
      {(g) => (
        <div>
          <p>
            Graph of {id}: {g.nodes.length} nodes, {g.edges.length} edges.
          </p>
          {(g.depthLimited || g.nodesLimited) && (
            <p role="note" data-testid="graph-cut">
              This graph was cut:{' '}
              {[
                g.depthLimited && `it stops at depth ${g.depth}`,
                g.nodesLimited && `it holds at most ${GRAPH_MAX_NODES} nodes`,
              ]
                .filter(Boolean)
                .join(' and ')}
              .
            </p>
          )}
          <ul aria-label={`Graph edges of ${id}`}>
            {g.edges.map((e, i) => (
              <li key={i}>
                {e.src} {e.type} {e.dst}
              </li>
            ))}
          </ul>
        </div>
      )}
    </LoadedBody>
  );
}

export function KnowledgeView({ api, project }: ViewProps) {
  const version = useRefreshOn(api, project, ['board']);
  const [draft, setDraft] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [entry, setEntry] = useState<string | null>(null);
  const paged = usePaged(
    async (cursor) => {
      if (text === null) return { items: [], next: null };
      const r = await api.call(
        'knowledge.query',
        { text, offset: offsetOf(cursor), limit: PAGE_SIZE },
        project,
      );
      return { items: r.items, next: offsetCursor(r.nextOffset), total: r.total };
    },
    [api, project, text, version],
  );
  return (
    <div>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim() !== '') {
            setText(draft.trim());
            setEntry(null);
          }
        }}
      >
        <input
          type="search"
          aria-label="Search the knowledge store"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit">Search</button>
      </form>
      {text === null ? (
        <p>Search to find entries.</p>
      ) : (
        <PagedBody paged={paged} what="results" empty={`Nothing matches "${text}".`}>
          {(items) => (
            <ul aria-label="Results">
              {items.map((h) => (
                <li key={h.id}>
                  <strong>{h.id}</strong> (score {h.score.toFixed(2)}){' '}
                  <button type="button" onClick={() => setEntry(h.id)}>
                    Open {h.id}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </PagedBody>
      )}
      {entry !== null && (
        <article aria-label={`Entry ${entry}`}>
          <h3>{entry}</h3>
          <Related key={`r-${entry}`} api={api} project={project} id={entry} version={version} />
          <Graph key={`g-${entry}`} api={api} project={project} id={entry} version={version} />
        </article>
      )}
    </div>
  );
}
