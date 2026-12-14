import { useState } from 'react';
import {
  Button,
  EmptyState,
  List,
  ListRow,
  Notice,
  RowId,
  TextField,
  Toolbar,
} from '../design/index.js';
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
    [api, project, id],
    version,
  );
  return (
    <PagedBody paged={paged} what="related entries" empty="This entry has no related entries.">
      {(items) => (
        <List aria-label={`Related to ${id}`}>
          {items.map((r, i) => (
            <ListRow key={`${r.id}-${i}`}>
              {r.id} ({r.type}, {r.direction === 'out' ? 'from' : 'to'} {r.from}, depth {r.depth})
            </ListRow>
          ))}
        </List>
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
            <Notice data-testid="graph-cut">
              This graph was cut:{' '}
              {[
                g.depthLimited && `it stops at depth ${g.depth}`,
                g.nodesLimited && `it holds at most ${GRAPH_MAX_NODES} nodes`,
              ]
                .filter(Boolean)
                .join(' and ')}
              .
            </Notice>
          )}
          <List aria-label={`Graph edges of ${id}`}>
            {g.edges.map((e, i) => (
              <ListRow key={i}>
                {e.src} {e.type} {e.dst}
              </ListRow>
            ))}
          </List>
        </div>
      )}
    </LoadedBody>
  );
}

export function KnowledgeView({ api, project, focusId }: ViewProps) {
  const version = useRefreshOn(api, project, ['board']);
  const [draft, setDraft] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [entry, setEntry] = useState<string | null>(focusId ?? null);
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
    [api, project, text],
    version,
  );
  return (
    <div>
      <Toolbar
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim() !== '') {
            setText(draft.trim());
            setEntry(null);
          }
        }}
      >
        <TextField
          type="search"
          aria-label="Search the knowledge store"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button type="submit" variant="primary">
          Search
        </Button>
      </Toolbar>
      {text === null ? (
        <EmptyState>Type a word and press Enter to find entries.</EmptyState>
      ) : (
        <PagedBody paged={paged} what="results" empty={`Nothing matches "${text}".`}>
          {(items) => (
            <List aria-label="Results">
              {items.map((h) => (
                <ListRow
                  key={h.id}
                  selected={entry === h.id}
                  detail={
                    entry === h.id && (
                      <div aria-label={`Entry ${h.id}`}>
                        <h3>{h.id}</h3>
                        <Related api={api} project={project} id={h.id} version={version} />
                        <Graph api={api} project={project} id={h.id} version={version} />
                      </div>
                    )
                  }
                >
                  <RowId>{h.id}</RowId> <span>(score {h.score.toFixed(2)})</span>
                  <Button
                    variant="ghost"
                    data-nav
                    aria-expanded={entry === h.id}
                    onClick={() => setEntry(entry === h.id ? null : h.id)}
                  >
                    {entry === h.id ? 'Close' : 'Open'} {h.id}
                  </Button>
                </ListRow>
              ))}
            </List>
          )}
        </PagedBody>
      )}
    </div>
  );
}
