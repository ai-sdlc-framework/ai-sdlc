import { useEffect, useRef, useState } from 'react';
import { ERROR_REASONS, type CallResponse } from '@ai-sdlc/control-contract';
import {
  Button,
  EmptyState,
  KeyValueList,
  Notice,
  StatusBadge,
  TextField,
  Toolbar,
} from '../design/index.js';
import { DetailBack, useNavigate, type NavTo } from '../nav.js';
import { KnowledgeGraph, RELATION_WORDS, trunkClass } from './KnowledgeGraph.js';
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
import styles from './KnowledgeView.module.css';

/** The graph call asks for at most this many entries; the service clamps it to 200. */
export const GRAPH_MAX_NODES = 16;
export const DEFAULT_DEPTH = 2;
const DEPTHS = [1, 2, 3] as const;

type Detail = NonNullable<CallResponse<'knowledge.get'>['entry']>;

const cap = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);

const DECAY_WORDS: Record<string, string> = {
  volatile: 'changes often',
  seasonal: 'changes with releases',
  durable: 'rarely changes',
  evergreen: 'does not expire',
};
const AUTHORITY_WORDS: Record<string, string> = {
  canonical: 'Canonical: the source of record',
  specialist: 'Checked by a specialist',
  inferred: 'Inferred by an agent, not yet checked',
};

function Dot({ trunk }: { trunk: string }) {
  return <span className={`${styles.dot} ${trunkClass(trunk)}`} aria-hidden="true" />;
}

function AuthorityBadge({ authority }: { authority: string }) {
  return <StatusBadge status={authority === 'inferred' ? 'held' : 'done'}>{authority}</StatusBadge>;
}

/** The entries of one trunk and type, paged. */
function TypeEntries(props: {
  api: ViewProps['api'];
  project: string;
  trunk: string;
  type: string;
  text: string | null;
  version: number;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const { api, project, trunk, type, text, version } = props;
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'knowledge.tree',
        { trunk, type, text: text ?? undefined, offset: offsetOf(cursor), limit: PAGE_SIZE },
        project,
      );
      return { items: r.items, next: offsetCursor(r.nextOffset), total: r.total };
    },
    [api, project, trunk, type, text],
    version,
  );
  return (
    <PagedBody paged={paged} what="entries" empty="No entries.">
      {(items) => (
        <ul className={styles.entries} aria-label={`${cap(trunk)} ${type} entries`}>
          {items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                data-nav
                className={styles.entry}
                aria-current={props.selected === n.id ? 'true' : undefined}
                title={n.title}
                onClick={() => props.onSelect(n.id)}
              >
                <span className={styles.entryId}>{n.id}</span>
                <span
                  className={
                    n.superseded ? `${styles.entryTitle} ${styles.struck}` : styles.entryTitle
                  }
                >
                  {n.title}
                </span>
                {n.authority === 'inferred' && (
                  <span className={styles.inferred} title="inferred: not yet checked">
                    inferred
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </PagedBody>
  );
}

function Tree(props: {
  api: ViewProps['api'];
  project: string;
  tree: CallResponse<'knowledge.tree'>;
  text: string | null;
  version: number;
  openKeys: Set<string>;
  toggle: (key: string) => void;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const searching = props.text !== null;
  const rows = props.tree.trunks.filter((t) => !searching || t.count > 0);
  if (rows.length === 0 && searching) {
    return <EmptyState>No entry matches "{props.text}".</EmptyState>;
  }
  return (
    <div role="tree" aria-label="Trunks, types and entries">
      {rows.map((t) => {
        const openT = searching || props.openKeys.has(t.trunk);
        return (
          <div key={t.trunk}>
            <button
              type="button"
              data-nav
              className={`${styles.node} ${styles.trunk}`}
              aria-expanded={openT}
              onClick={() => props.toggle(t.trunk)}
            >
              <span className={styles.chev} aria-hidden="true">
                {openT ? '▾' : '▸'}
              </span>
              <Dot trunk={t.trunk} />
              <span className={styles.grow}>{cap(t.trunk)}</span>
              <span className={styles.count}>{t.count}</span>
            </button>
            {openT &&
              t.types.map((ty) => {
                const key = `${t.trunk}/${ty.type}`;
                const openTy = searching || props.openKeys.has(key);
                return (
                  <div key={key}>
                    <button
                      type="button"
                      data-nav
                      className={`${styles.node} ${styles.type}`}
                      aria-expanded={openTy}
                      onClick={() => props.toggle(key)}
                    >
                      <span className={styles.chev} aria-hidden="true">
                        {openTy ? '▾' : '▸'}
                      </span>
                      <span className={styles.grow}>{ty.type}</span>
                      <span className={styles.count}>{ty.count}</span>
                    </button>
                    {openTy && (
                      <TypeEntries
                        api={props.api}
                        project={props.project}
                        trunk={t.trunk}
                        type={ty.type}
                        text={props.text}
                        version={props.version}
                        selected={props.selected}
                        onSelect={props.onSelect}
                      />
                    )}
                  </div>
                );
              })}
          </div>
        );
      })}
    </div>
  );
}

/** What a proof opens: the view of a decision, a task or a plan. */
const PROOF_VIEW: Record<string, NavTo['entry'] | undefined> = {
  decision: 'Decisions',
  task: 'Tasks',
  rfc: 'Plans',
};

function EntryDetail(props: { detail: Detail; onSelect: (id: string) => void }) {
  const { detail: d } = props;
  const navigate = useNavigate();
  const pct = Math.round(d.confidence * 100);
  const proofView = d.proof ? PROOF_VIEW[d.proof.kind] : undefined;
  const groups: { word: string; type: string; rows: Detail['relations'] }[] = [];
  const types = [
    ...new Set([...Object.keys(RELATION_WORDS), ...d.relations.map((r) => r.relation)]),
  ];
  for (const type of types) {
    for (const dir of ['out', 'in'] as const) {
      const rows = d.relations.filter((r) => r.relation === type && r.direction === dir);
      if (rows.length === 0) continue;
      const words = RELATION_WORDS[type] ?? [type, `${type} (incoming)`];
      groups.push({ word: words[dir === 'out' ? 0 : 1], type, rows });
    }
  }
  return (
    <div aria-label={`Entry ${d.id}`} role="group">
      <DetailBack />
      <div className={styles.head}>
        <span className={styles.mono}>{d.id}</span>
        <span className={styles.chip}>
          <Dot trunk={d.trunk} />
          {d.trunk}
        </span>
        <span className={styles.chip}>{d.type}</span>
        <AuthorityBadge authority={d.authority} />
        {d.superseded && <span className={styles.chip}>superseded</span>}
      </div>
      <h3 className={d.superseded ? `${styles.title} ${styles.struck}` : styles.title}>
        {d.title}
      </h3>
      {d.value !== d.title && <p>{d.value}</p>}
      <div className={styles.sub}>
        <span>Observed {d.observed}</span>
        <span>
          {d.decay}: {DECAY_WORDS[d.decay] ?? d.decay}
        </span>
      </div>
      {d.superseded && d.supersededBy && (
        <Notice className={styles.note} data-testid="superseded-note">
          <strong>Superseded.</strong>{' '}
          <Button variant="ghost" onClick={() => props.onSelect(d.supersededBy!)}>
            {d.supersededBy}
          </Button>{' '}
          replaces it; this entry stays for history and is never used as context.
        </Notice>
      )}
      {d.authority === 'inferred' && !d.superseded && d.reverify && (
        <Notice className={styles.note} data-testid="reverify-note">
          <strong>Re-verify.</strong> {d.reverify}
        </Notice>
      )}
      <KeyValueList
        aria-label="Entry fields"
        items={[
          {
            key: 'confidence',
            label: 'Confidence',
            value: (
              <>
                <svg
                  className={styles.meter}
                  width="96"
                  height="8"
                  role="meter"
                  aria-label="Confidence"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                >
                  <rect className={styles.meterTrack} width="96" height="8" rx="4" />
                  <rect className={styles.meterFill} width={pct * 0.96} height="8" rx="4" />
                </svg>
                {d.confidence.toFixed(2)}
              </>
            ),
          },
          {
            key: 'authority',
            label: 'Authority',
            value: AUTHORITY_WORDS[d.authority] ?? d.authority,
          },
          {
            key: 'decay',
            label: 'Decay',
            value: `${d.decay} ${DECAY_WORDS[d.decay] ?? ''}`.trim(),
          },
          { key: 'source', label: 'Source', value: d.source },
          { key: 'observed', label: 'Observed', value: d.observed },
          {
            key: 'proof',
            label: 'Proof',
            value: !d.proof ? (
              <span className={styles.muted}>none: an inferred entry has no proof yet</span>
            ) : proofView ? (
              <Button
                variant="ghost"
                onClick={() =>
                  navigate(
                    { entry: proofView, focusId: d.proof!.id },
                    { focusId: d.id, label: `${d.id} ${d.title}` },
                  )
                }
              >
                {d.proof.id}
              </Button>
            ) : (
              <span className={styles.mono}>{d.proof.id}</span>
            ),
          },
        ]}
      />
      <h4>
        Relations <span className={styles.muted}>{d.relationsTotal}</span>
      </h4>
      {groups.length === 0 && (
        <p className={styles.muted}>No relations. The entry stands on its own.</p>
      )}
      {groups.map((g) => (
        <div key={`${g.type}-${g.word}`}>
          <div className={styles.relHead}>
            <span
              className={`${styles.line} ${(styles as Record<string, string>)[g.type] ?? ''}`}
              aria-hidden="true"
            />
            {g.word} <span className={styles.muted}>{g.rows.length}</span>
          </div>
          <ul className={styles.relList} aria-label={g.word}>
            {g.rows.map((r) => (
              <li key={`${r.direction}-${r.id}`}>
                <button
                  type="button"
                  className={styles.rel}
                  title={`Open ${r.id}`}
                  onClick={() => props.onSelect(r.id)}
                >
                  <Dot trunk={r.trunk} />
                  <span className={styles.entryId}>{r.id}</span>
                  <span
                    className={
                      r.superseded ? `${styles.entryTitle} ${styles.struck}` : styles.entryTitle
                    }
                  >
                    {r.title}
                  </span>
                  <span aria-hidden="true">›</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Legend() {
  const rel = ['supports', 'depends_on', 'supersedes', 'contradicts'];
  return (
    <div className={styles.legend} aria-label="Legend">
      {rel.map((t) => (
        <span key={t} className={styles.leg}>
          <span
            className={`${styles.line} ${(styles as Record<string, string>)[t] ?? ''}`}
            aria-hidden="true"
          />
          {RELATION_WORDS[t]![0].toLowerCase()}
        </span>
      ))}
      <span className={styles.sep} />
      {['systems', 'products', 'customers', 'decisions', 'people', 'process'].map((t) => (
        <span key={t} className={styles.leg}>
          <Dot trunk={t} />
          {t}
        </span>
      ))}
      <span className={styles.sep} />
      <span className={styles.leg}>
        <span className={`${styles.dot} ${styles.filled}`} aria-hidden="true" />
        checked
      </span>
      <span className={styles.leg}>
        <span className={`${styles.dot} ${styles.hollow}`} aria-hidden="true" />
        inferred
      </span>
      <span className={styles.leg}>
        <span className={styles.ringKey} aria-hidden="true" />
        ring = confidence
      </span>
      <span className={styles.spacer} />
      <span className={styles.leg}>
        Arrow keys move, <kbd>Enter</kbd> opens, <kbd>Esc</kbd> goes back
      </span>
    </div>
  );
}

/** The search row of the tree column; without `onSearch` the field is disabled, with no button. */
function SearchBar(props: { onSearch?: (draft: string) => void }) {
  const [draft, setDraft] = useState('');
  const disabled = !props.onSearch;
  return (
    <Toolbar
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSearch?.(draft);
      }}
    >
      <TextField
        type="search"
        aria-label="Search the knowledge store"
        placeholder="Search entries"
        disabled={disabled}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      {!disabled && (
        <Button type="submit" variant="primary">
          Search
        </Button>
      )}
    </Toolbar>
  );
}

function EmptyStore({ trunks }: { trunks: string[] }) {
  return (
    <div className={styles.grid}>
      <section className={styles.tree} aria-label="Knowledge tree">
        <div className={styles.treeHead}>
          <span>0 entries</span>
        </div>
        <SearchBar />
        <div className={styles.treeBody} role="tree" aria-label="Trunks">
          {trunks.map((t) => (
            <div key={t} className={`${styles.node} ${styles.trunk} ${styles.disabled}`}>
              <span className={styles.chev} aria-hidden="true" />
              <Dot trunk={t} />
              <span className={styles.grow}>{cap(t)}</span>
              <span className={styles.count}>0</span>
            </div>
          ))}
        </div>
      </section>
      <section className={styles.empty}>
        <div className={styles.emptyBox} role="status">
          <h3>The knowledge store is empty</h3>
          <p>
            Entries come from knowledge capture: facts taken from conversations, documents and
            review findings. Each one starts as inferred, with a confidence and a note on when to
            check it again.
          </p>
          <p className={styles.muted}>
            The tree and the graph fill in as entries are captured. There is nothing to do here.
          </p>
        </div>
      </section>
    </div>
  );
}

const counted = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function GraphBar(props: {
  center: string;
  graph: CallResponse<'knowledge.graph'>;
  depth: number;
  onDepth: (d: number) => void;
}) {
  const { graph: g, depth } = props;
  return (
    <>
      <div className={styles.bar}>
        <span className={styles.muted}>Around</span>
        <span className={styles.mono}>{props.center}</span>
        <span className={styles.muted}>
          {counted(g.nodes.length, 'entry', 'entries')} · {counted(g.edges.length, 'link', 'links')}
          {g.beyond > 0 && ` · ${g.beyond} more beyond depth ${depth}`}
        </span>
        <span className={styles.spacer} />
        <span className={styles.muted}>Depth</span>
        <span className={styles.segs} role="group" aria-label="Depth">
          {DEPTHS.map((n) => (
            <button
              key={n}
              type="button"
              className={styles.seg}
              aria-pressed={depth === n}
              onClick={() => props.onDepth(n)}
            >
              {n}
            </button>
          ))}
        </span>
      </div>
      {(g.nodesLimited || g.depthLimited) && (
        <Notice className={styles.cut} data-testid="graph-cut">
          This graph was cut:{' '}
          {[
            g.nodesLimited &&
              `it holds at most ${counted(g.nodes.length, 'entry', 'entries')}; ${g.hidden} more within depth ${g.depth} are hidden. Open an entry near the edge to see them`,
            g.depthLimited && `it stops at depth ${g.depth}`,
          ]
            .filter(Boolean)
            .join(' and ')}
          .
        </Notice>
      )}
    </>
  );
}

export function KnowledgeView({ api, project, focusId }: ViewProps) {
  const version = useRefreshOn(api, project, ['board']);
  const [text, setText] = useState<string | null>(null);
  const [entry, setEntry] = useState<string | null>(focusId ?? null);
  const [focus, setFocus] = useState<string | null>(focusId ?? null);
  const [depth, setDepth] = useState<number>(DEFAULT_DEPTH);
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());
  const treeBody = useRef<HTMLDivElement>(null);

  const tree = useLoaded(
    () => api.call('knowledge.tree', { text: text ?? undefined, limit: 1 }, project),
    [api, project, text, version],
  );
  const detail = useLoaded(
    async () =>
      entry === null ? null : (await api.call('knowledge.get', { id: entry }, project)).entry,
    [api, project, entry, version],
  );
  const graph = useLoaded(
    async () =>
      entry === null
        ? null
        : api.call('knowledge.graph', { id: entry, depth, maxNodes: GRAPH_MAX_NODES }, project),
    [api, project, entry, depth, version],
  );

  const loadedDetail = detail.kind === 'ready' ? detail.value : null;
  useEffect(() => {
    if (!loadedDetail) return;
    setOpenKeys(
      (s) => new Set([...s, loadedDetail.trunk, `${loadedDetail.trunk}/${loadedDetail.type}`]),
    );
  }, [loadedDetail?.id]);

  const select = (id: string) => {
    setEntry(id);
    setFocus(id);
  };
  const toggle = (key: string) =>
    setOpenKeys((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  if (tree.kind === 'ready' && tree.value.all === 0 && text === null) {
    return <EmptyStore trunks={tree.value.trunks.map((x) => x.trunk)} />;
  }

  const goBackToTree = () => {
    if (entry !== null && focus !== entry) {
      setFocus(entry);
      return;
    }
    treeBody.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus();
  };

  return (
    <div className={styles.grid}>
      <section className={styles.tree} aria-label="Knowledge tree">
        <div className={styles.treeHead}>
          <span>{tree.kind === 'ready' ? counted(tree.value.all, 'entry', 'entries') : ''}</span>
        </div>
        <SearchBar onSearch={(d) => setText(d.trim() === '' ? null : d.trim())} />
        <div className={styles.treeBody} ref={treeBody}>
          <LoadedBody loaded={tree} what="the knowledge store">
            {(t) => (
              <Tree
                api={api}
                project={project}
                tree={t}
                text={text}
                version={version}
                openKeys={openKeys}
                toggle={toggle}
                selected={entry}
                onSelect={select}
              />
            )}
          </LoadedBody>
        </div>
      </section>
      <div className={styles.main}>
        {entry === null ? (
          <EmptyState>Choose an entry in the tree to see its graph and its detail.</EmptyState>
        ) : (
          <>
            <section className={styles.graphPane} aria-label="Knowledge graph">
              {graph.kind === 'failed' && graph.reason === ERROR_REASONS.storeReadUnsupported ? (
                <EmptyState>
                  This project's knowledge store can't show a graph yet. The tree and entry detail
                  still work.
                </EmptyState>
              ) : (
                <LoadedBody loaded={graph} what="the graph">
                  {(g) =>
                    g === null ? null : (
                      <>
                        <GraphBar center={entry} graph={g} depth={depth} onDepth={setDepth} />
                        <KnowledgeGraph
                          graph={g}
                          center={entry}
                          focus={focus !== null && g.nodes.includes(focus) ? focus : entry}
                          onFocus={setFocus}
                          onOpen={select}
                          onEscape={goBackToTree}
                        />
                        <Legend />
                      </>
                    )
                  }
                </LoadedBody>
              )}
            </section>
            <section className={styles.detail} aria-label="Entry detail">
              <LoadedBody loaded={detail} what="the entry">
                {(d) =>
                  d === null ? (
                    <EmptyState>{entry} is not in the knowledge store.</EmptyState>
                  ) : (
                    <EntryDetail detail={d} onSelect={select} />
                  )
                }
              </LoadedBody>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
