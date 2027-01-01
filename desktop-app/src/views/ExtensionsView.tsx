import { useEffect, useRef, useState } from 'react';
import { ControlCallError, type CallResponse } from '@ai-sdlc/control-contract';
import {
  Button,
  ButtonGroup,
  EmptyState,
  ErrorState,
  KeyValueList,
  List,
  ListRow,
  Notice,
  RowMeta,
  Splitter,
  TextField,
  useSplitWidth,
} from '../design/index.js';
import { useNavigate } from '../nav.js';
import { INSTALL_HINT, type ViewApi } from '../service.js';
import { SafeText } from './SafeText.js';
import styles from './ExtensionsView.module.css';
import {
  LoadedBody,
  PAGE_SIZE,
  PagedBody,
  offsetCursor,
  offsetOf,
  useLoaded,
  usePaged,
  type ViewProps,
} from './use-view.js';
import { callWrite } from './write.js';

type Page = Extract<CallResponse<'extensions.list'>, { ok: true }>;
type Item = Page['items'][number];
type Kind = Item['kind'];
interface Ref {
  kind: Kind;
  id: string;
}

/** The seven kinds a session loads, with the words of the filter. */
export const KIND_LABELS: Record<Kind, { one: string; many: string }> = {
  plugin: { one: 'Plugin', many: 'Plugins' },
  agent: { one: 'Agent', many: 'Agents' },
  skill: { one: 'Skill', many: 'Skills' },
  command: { one: 'Command', many: 'Commands' },
  hook: { one: 'Hook', many: 'Hooks' },
  rule: { one: 'Rule', many: 'Rules' },
  mcp: { one: 'MCP server', many: 'MCP servers' },
};
const KINDS = Object.keys(KIND_LABELS) as Kind[];

const SOURCE: Record<Item['source'], string> = {
  project: 'project',
  user: 'user',
  plugin: 'plugin',
};

/** What an older service is told apart by: it does not know the call. */
export const noExtensionCalls = (): string =>
  `This service cannot list extensions. Update the service, then run ${INSTALL_HINT}.`;

/** How long after the last key the name or source filter reads again. */
export const FILTER_DELAY_MS = 200;

/** The list pane's width in rem; the values match the stylesheet's default and limits. */
const SPLIT = {
  storageKey: 'ai-sdlc.split.extensions',
  property: '--split-list',
  defaultRem: 22.5,
  minRem: 15,
  restRem: 28.5,
};

function known(e: unknown): never {
  if (e instanceof ControlCallError && e.code === 'unknown-call') {
    throw new Error(noExtensionCalls());
  }
  throw e;
}

/** A mark is a word with its own border, never a color. */
function Mark({ mark }: { mark: Item['mark'] }) {
  return (
    <span className={styles.mark} data-mark={mark}>
      {mark}
    </span>
  );
}

const sourceText = (item: Item): string =>
  item.plugin ? `${SOURCE[item.source]}, plugin ${item.plugin}` : SOURCE[item.source];

function routeText(item: Item): string {
  if (item.route === 'pull-request') return 'Project file: a change goes through a pull request.';
  if (item.route === 'user-file') return 'Your own file in the Claude user folder.';
  return `Read-only: ${item.reason ?? 'the service gave no reason'}.`;
}

/** Plugins and servers are switched per role, and so is everything a plugin brings. */
const inLoadout = (item: Item): boolean =>
  item.kind === 'plugin' || item.kind === 'mcp' || item.plugin !== undefined;

const ROLE_LABELS = [
  ['planner', 'Planner'],
  ['operator-dispatch', 'Dispatch'],
  ['executor', 'Executors'],
] as const;

async function rolesLoading(api: ViewApi, project: string, item: Item): Promise<string> {
  const view = await api.call('hierarchy.loadout', {}, project);
  if (!view.ok) return `Not known: ${view.reason}`;
  const server = item.kind === 'mcp';
  const name = server || item.kind === 'plugin' ? item.name : item.plugin;
  const row = view.rows.find((r) => r.kind === (server ? 'server' : 'plugin') && r.name === name);
  if (!row) return 'Not known: the loadout does not list it.';
  const on = ROLE_LABELS.filter(([role]) => row.roles[role].on).map(([, label]) => label);
  return on.length > 0 ? `Sessions of: ${on.join(', ')}` : 'No role loads it.';
}

/** Which sessions load the item, where the loadout does not say. */
function loadedByMark(item: Item): string | undefined {
  if (item.mark === 'replaced') return 'No session: another copy of this name replaces it.';
  if (item.mark === 'switched off' && (item.kind === 'hook' || !inLoadout(item))) {
    return 'No session: it is switched off in the settings.';
  }
  if (inLoadout(item)) return undefined;
  if (item.mark === 'not known') return 'Not known.';
  return item.source === 'project'
    ? 'Every session in this project.'
    : 'Every session of this user on this machine.';
}

function LoadedBy({ api, project, item }: ViewProps & { item: Item }) {
  const fixed = loadedByMark(item);
  const roles = useLoaded(
    () => (fixed === undefined ? rolesLoading(api, project, item) : Promise.resolve(fixed)),
    [api, project, item.id, fixed],
  );
  if (roles.kind === 'loading') return <>Reading the loadout.</>;
  if (roles.kind === 'failed') return <>Not known: {roles.message}</>;
  return <>{roles.value}</>;
}

/** A project file git ignores: its path, why it cannot change here, and the way to edit it. */
function Ignored({ api, project, item }: ViewProps & { item: Item }) {
  const [refused, setRefused] = useState<string | null>(null);
  async function open() {
    setRefused(null);
    try {
      let cursor: string | undefined;
      do {
        const page = await api.call('worktrees.list', { cursor, limit: 200 }, project);
        const main = page.items.find((w) => w.main);
        if (main) {
          const r = await callWrite(
            api,
            'worktrees.openInEditor',
            { worktree: main.path },
            project,
          );
          if (!r.ok) setRefused(r.reason);
          return;
        }
        cursor = page.cursor ?? undefined;
      } while (cursor !== undefined);
      setRefused('The project folder is not in the worktree list.');
    } catch (e) {
      setRefused(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <div>
      <Notice>
        <span>
          <span className={styles.path}>{item.file}</span>: {item.reason}. Edit it in your editor.
        </span>
      </Notice>
      <Button onClick={() => void open()}>Open project in editor</Button>
      {refused && <ErrorState role="alert">{refused}</ErrorState>}
    </div>
  );
}

function Detail({ api, project, open }: ViewProps & { open: Ref }) {
  const navigate = useNavigate();
  const loaded = useLoaded(
    () => api.call('extensions.show', open, project).catch(known),
    [api, project, open.kind, open.id],
  );
  return (
    <LoadedBody loaded={loaded} what="the extension">
      {(r) => {
        if (!r.ok) return <ErrorState role="status">Could not show it: {r.reason}</ErrorState>;
        const { item } = r;
        return (
          <article className={styles.text} aria-label={`Extension ${item.name}`}>
            <h3 className={styles.title}>{item.name}</h3>
            <KeyValueList
              aria-label={`Facts of ${item.name}`}
              items={[
                { key: 'kind', label: 'Kind', value: KIND_LABELS[item.kind].one },
                { key: 'mark', label: 'Mark', value: <Mark mark={item.mark} /> },
                { key: 'source', label: 'Source', value: sourceText(item) },
                {
                  key: 'file',
                  label: 'File',
                  value: <span className={styles.path}>{item.file}</span>,
                },
                { key: 'route', label: 'Route', value: routeText(item) },
                {
                  key: 'loaded',
                  label: 'Loaded by',
                  value: <LoadedBy api={api} project={project} item={item} />,
                },
              ]}
            />
            {inLoadout(item) && (
              <Button
                variant="ghost"
                onClick={() =>
                  navigate(
                    { entry: 'Settings', focusId: 'loadout' },
                    { focusId: `${item.kind}/${item.id}`, label: item.name },
                  )
                }
              >
                Open the loadout in Settings
              </Button>
            )}
            {item.ignored && <Ignored api={api} project={project} item={item} />}
            {r.problems.map((p) => (
              <Notice key={p}>{p}</Notice>
            ))}
            {r.truncated && <Notice>The text is cut.</Notice>}
            {r.text === '' ? (
              <EmptyState>This item has no text to show.</EmptyState>
            ) : (
              <SafeText text={r.text} label={`Text of ${item.name}`} />
            )}
          </article>
        );
      }}
    </LoadedBody>
  );
}

/** The `<kind>/<id>` a back link returns to. */
function refOf(focusId: string | null | undefined): Ref | null {
  const [kind, id] = (focusId ?? '').split('/');
  return id && KINDS.includes(kind as Kind) ? { kind: kind as Kind, id } : null;
}

/** Everything a session of the project loads (RFC-0073): a list with filters, and one detail. */
export function ExtensionsView(props: ViewProps) {
  const { api, project, focusId } = props;
  const [kind, setKind] = useState<Kind | null>(null);
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Ref | null>(() => refOf(focusId));
  const [problems, setProblems] = useState<string[]>([]);
  const split = useSplitWidth(SPLIT);
  const pane = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), FILTER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  useEffect(() => {
    if (pane.current) pane.current.scrollTop = 0;
  }, [open?.id]);
  const paged = usePaged(
    async (cursor) => {
      const r = await api
        .call(
          'extensions.list',
          {
            offset: offsetOf(cursor),
            limit: PAGE_SIZE,
            ...(kind === null ? {} : { kind }),
            ...(query === '' ? {} : { query }),
          },
          project,
        )
        .catch(known);
      if (!r.ok) throw new Error(r.reason);
      setProblems(r.problems);
      return { items: r.items, next: offsetCursor(r.nextOffset), total: r.total };
    },
    [api, project, kind, query],
  );
  const filter = (value: Kind | null, label: string) => (
    <Button
      key={label}
      variant="ghost"
      aria-pressed={kind === value}
      onClick={() => setKind(value)}
    >
      {label}
    </Button>
  );
  return (
    <div className={styles.split} ref={split.ref}>
      <section className={styles.left} aria-label="Extension list">
        <ButtonGroup label="Kind" className={styles.kinds}>
          {filter(null, 'All')}
          {KINDS.map((k) => filter(k, KIND_LABELS[k].many))}
        </ButtonGroup>
        <TextField
          type="search"
          aria-label="Filter by name or source"
          placeholder="Name or source"
          maxLength={200}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <div role="status" className="visually-hidden">
          {paged.status === 'ready' && `${paged.total ?? 0} extensions match.`}
        </div>
        {problems.map((p) => (
          <Notice key={p}>{p}</Notice>
        ))}
        <PagedBody paged={paged} what="extensions" empty="No extension matches.">
          {(items) => (
            <List aria-label="Extensions">
              {items.map((item) => (
                <ListRow key={`${item.kind}/${item.id}`} selected={open?.id === item.id}>
                  <button
                    type="button"
                    className={styles.row}
                    data-nav
                    onClick={() => setOpen({ kind: item.kind, id: item.id })}
                  >
                    <span className={styles.name}>{item.name}</span>
                    <span className="visually-hidden">, </span>
                    <RowMeta>
                      {KIND_LABELS[item.kind].one}, {sourceText(item)}
                    </RowMeta>
                    <span className="visually-hidden">, </span>
                    <Mark mark={item.mark} />
                  </button>
                </ListRow>
              ))}
            </List>
          )}
        </PagedBody>
      </section>
      <Splitter label="Width of the extension list" split={split} />
      {/* A focusable region, so the arrow keys scroll the text instead of moving rows. */}
      <section
        ref={pane}
        className={styles.right}
        role="region"
        aria-label="Extension detail"
        data-pane="detail"
        tabIndex={0}
      >
        {open ? (
          <Detail key={`${open.kind}/${open.id}`} {...props} open={open} />
        ) : (
          <p className={styles.hint}>Select an extension. j k move, Enter opens.</p>
        )}
      </section>
    </div>
  );
}
