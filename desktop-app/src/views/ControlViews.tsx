import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { CallResponse, EventSource } from '@ai-sdlc/control-contract';
import {
  Button,
  Card,
  CodeBlock,
  EmptyState,
  ErrorState,
  KeyValueList,
  List,
  ListRow,
  LoadingState,
  Notice,
  RowId,
  RowMeta,
  StateBadge,
  Table,
} from '../design/index.js';
import type { ViewApi } from '../service.js';
import type { ViewProps } from './use-view.js';
import { HierarchyControls } from './HierarchyControls.js';
import { LoadoutSection } from './LoadoutSection.js';
import { TranscriptsSection } from './TranscriptsSection.js';
import { callWrite } from './write.js';
import { SessionsContext, readSessions, type SessionsRead } from './sessions.js';
import { ATTACH_ATTRIBUTE, AttachedTerminal, useAttachedTerminal } from './attached-terminal.js';
import type { CreateTerm } from './xterm-term.js';
import styles from './ControlViews.module.css';

type Load<T> =
  { kind: 'loading' } | { kind: 'failed'; message: string } | { kind: 'ready'; value: T };

/**
 * How often the open Sessions view reads again. A session's state comes from tmux and the session
 * registry, which the service does not watch, so no event reports that a window died or went idle.
 */
export const SESSIONS_POLL_MS = 10_000;

/**
 * Reads with `read` when it mounts and again on an event of the project from one of `sources`
 * (or after a gap in the events). A failed read keeps what was shown and says so. With `pollMs` it
 * also reads at that interval while mounted, unless the window is hidden or a read is in flight.
 */
export function useRead<T>(
  api: ViewApi,
  project: string,
  read: () => Promise<T>,
  sources: readonly EventSource[],
  pollMs?: number,
): { load: Load<T>; stale: string | null; reload: () => void } {
  const [load, setLoad] = useState<Load<T>>({ kind: 'loading' });
  const [stale, setStale] = useState<string | null>(null);
  const readRef = useRef(read);
  readRef.current = read;
  const generation = useRef(0);
  const inFlight = useRef(false);
  const run = useCallback(() => {
    // A late answer of an older read never replaces a newer one.
    const mine = ++generation.current;
    inFlight.current = true;
    readRef.current().then(
      (value) => {
        if (mine !== generation.current) return;
        inFlight.current = false;
        setStale(null);
        setLoad({ kind: 'ready', value });
      },
      (e: unknown) => {
        if (mine !== generation.current) return;
        inFlight.current = false;
        const message = e instanceof Error ? e.message : String(e);
        setLoad((prev) => {
          if (prev.kind === 'ready') {
            setStale(message);
            return prev;
          }
          return { kind: 'failed', message };
        });
      },
    );
  }, []);
  useEffect(() => {
    run();
    return api.subscribeEvents((event) => {
      if (event.project === project && sources.includes(event.source)) run();
    });
    // `sources` is a constant of the view that passes it.
  }, [api, project, run]);
  useEffect(() => {
    if (pollMs === undefined) return;
    const timer = setInterval(() => {
      // A slow read is waited for: a newer one would discard its answer.
      if (!inFlight.current && document.visibilityState !== 'hidden') run();
    }, pollMs);
    return () => clearInterval(timer);
  }, [pollMs, run]);
  return { load, stale, reload: run };
}

export function Frame<T>(props: {
  title: string;
  state: { load: Load<T>; stale: string | null };
  isEmpty: (v: T) => boolean;
  emptyText: string;
  children: (v: T) => React.ReactNode;
}) {
  const { load, stale } = props.state;
  if (load.kind === 'loading') return <LoadingState>Loading {props.title}.</LoadingState>;
  if (load.kind === 'failed') {
    return (
      <ErrorState role="status">
        Could not read {props.title}: {load.message}
      </ErrorState>
    );
  }
  return (
    <>
      {stale && (
        <ErrorState>
          Could not refresh {props.title}; showing the last read. {stale}
        </ErrorState>
      )}
      {props.isEmpty(load.value) ? (
        <EmptyState>{props.emptyText}</EmptyState>
      ) : (
        props.children(load.value)
      )}
    </>
  );
}

/** Opens a worktree in the editor; a refusal shows its reason. */
function useLaunch(api: ViewApi, project: string) {
  const [refused, setRefused] = useState<string | null>(null);
  const launch = async (name: 'worktrees.openInEditor', params: { worktree: string }) => {
    setRefused(null);
    const r = await callWrite(api, name, params, project);
    if (!r.ok) setRefused(r.reason);
  };
  return { refused, launch };
}

// ── Sessions ─────────────────────────────────────────────────────────────────

/**
 * The hierarchy controls, then role, state and health of each session. It never asks for pane
 * text. The controls stay when no session is registered or the read fails, so Start is at hand.
 */
export function SessionsView({ createTerm, ...props }: ViewProps & { createTerm?: CreateTerm }) {
  if (useAttachedTerminal()) return <Sessions {...props} />;
  // On its own, the view holds its own terminal for as long as it is mounted.
  return (
    <AttachedTerminal
      api={props.api}
      keeps={(project) => project === props.project}
      createTerm={createTerm}
    >
      <Sessions {...props} />
    </AttachedTerminal>
  );
}

/** The sessions of a project, read again on events and every {@link SESSIONS_POLL_MS}. */
export function useSessionsRead(api: ViewApi, project: string, available = true): SessionsRead {
  return useRead(
    api,
    project,
    () => (available ? readSessions(api, project) : Promise.resolve([])),
    ['board', 'orchestrator'],
    SESSIONS_POLL_MS,
  );
}

/** Takes the read of the frame; on its own (the gallery) the view reads for itself. */
function Sessions(props: ViewProps) {
  const shared = useContext(SessionsContext);
  return shared ? <SharedSessions {...props} state={shared} /> : <OwnSessions {...props} />;
}

function OwnSessions(props: ViewProps) {
  return <SessionsBody {...props} state={useSessionsRead(props.api, props.project)} />;
}

function SharedSessions(props: ViewProps & { state: SessionsRead }) {
  // Opening the view reads again, so it does not show a read that is one interval old.
  const { load, reload } = props.state;
  useEffect(() => {
    if (load.kind !== 'loading') reload();
  }, []);
  return <SessionsBody {...props} />;
}

function SessionsBody({ api, project, state }: ViewProps & { state: SessionsRead }) {
  const { attached, toggle, slot } = useAttachedTerminal()!;
  const selected = attached?.project === project ? attached.session : null;
  return (
    <div className={styles.sessions}>
      <HierarchyControls
        api={api}
        project={project}
        sessions={state.load.kind === 'ready' ? state.load.value : null}
      />
      <div className={styles.split}>
        <Frame
          title="sessions"
          state={state}
          isEmpty={(rows) => rows.length === 0}
          emptyText="No session is registered."
        >
          {(rows) => (
            <Table aria-label="Sessions">
              <thead>
                <tr>
                  <th>Session</th>
                  <th>Role</th>
                  <th>State</th>
                  <th>Health</th>
                  <th>Terminal</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.entry.name}>
                    <td>
                      <RowId>{r.entry.name}</RowId>
                    </td>
                    <td>{r.entry.role}</td>
                    <td>
                      <StateBadge word={r.entry.status} />
                    </td>
                    <td>
                      {r.state}
                      {r.attached ? ', attached' : ''}
                    </td>
                    <td>
                      <Button
                        variant="ghost"
                        data-nav
                        {...{ [ATTACH_ATTRIBUTE]: r.entry.name }}
                        aria-pressed={selected === r.entry.name}
                        onClick={() => toggle(project, r.entry.name)}
                      >
                        Attach
                        <span className="visually-hidden"> {r.entry.name}</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Frame>
        {/* After the first read, so the terminal is fitted once, under the table. */}
        {state.load.kind !== 'loading' && <div ref={slot} className={styles.slot} />}
      </div>
    </div>
  );
}

// ── Worktrees ────────────────────────────────────────────────────────────────

type Summary = CallResponse<'worktrees.diffSummary'>;
type FileDiff = CallResponse<'worktrees.fileDiff'>;

/** The most files one summary can name (`HARD_MAX_DIFF_FILES` of the service). */
const MAX_CHANGED_FILES = 1000;

const REFUSED: Record<string, string> = {
  'not-a-registered-worktree': 'This is not a registered worktree.',
  'no-base': 'The worktree has no base to compare with.',
  'git-failed': 'Git could not produce the diff.',
  'bad-file-path': 'The file path was refused.',
};

function Changes({ api, project, path }: ViewProps & { path: string }) {
  const [file, setFile] = useState<string | null>(null);
  const state = useRead<Summary>(
    api,
    project,
    () =>
      api.call('worktrees.diffSummary', { worktree: path, maxFiles: MAX_CHANGED_FILES }, project),
    ['board', 'orchestrator'],
  );
  const { load, stale } = state;
  if (load.kind === 'loading') return <LoadingState>Loading changes.</LoadingState>;
  if (load.kind === 'failed')
    return <ErrorState role="status">Could not read the changes: {load.message}</ErrorState>;
  const sum = load.value;
  const staleNote = stale && (
    <ErrorState>Could not refresh the changes; showing the last read. {stale}</ErrorState>
  );
  if (!sum.ok) {
    return (
      <div>
        {staleNote}
        <ErrorState>{REFUSED[sum.reason]}</ErrorState>
      </div>
    );
  }
  if (sum.files.length === 0) return <EmptyState>No file changed.</EmptyState>;
  return (
    <div>
      {staleNote}
      <List aria-label="Changed files">
        {sum.files.map((f) => (
          <ListRow
            key={f.path}
            selected={file === f.path}
            keepFocus
            detail={
              file === f.path && (
                <FileDiffView api={api} project={project} worktree={path} file={f.path} />
              )
            }
          >
            <Button
              variant="ghost"
              data-nav
              aria-expanded={file === f.path}
              className={styles.path}
              onClick={(e) => {
                // WebKit does not focus a clicked button; Escape needs focus on the row.
                e.currentTarget.focus();
                setFile(file === f.path ? null : f.path);
              }}
            >
              {f.path}
            </Button>
            {f.binary ? (
              <span>binary</span>
            ) : (
              <span>
                +{f.added} -{f.removed}
              </span>
            )}
          </ListRow>
        ))}
      </List>
      {sum.omitted > 0 && (
        <Notice>
          The list is cut: {sum.files.length} of {sum.totalFiles} files are shown.
        </Notice>
      )}
    </div>
  );
}

function FileDiffView(props: ViewProps & { worktree: string; file: string }) {
  const { api, project, worktree, file } = props;
  const [diff, setDiff] = useState<Load<FileDiff>>({ kind: 'loading' });
  useEffect(() => {
    let live = true;
    setDiff({ kind: 'loading' });
    const run = () =>
      api.call('worktrees.fileDiff', { worktree, file }, project).then(
        (value) => live && setDiff({ kind: 'ready', value }),
        (e: unknown) =>
          live && setDiff({ kind: 'failed', message: e instanceof Error ? e.message : String(e) }),
      );
    void run();
    const off = api.subscribeEvents((event) => {
      if (event.project === project) void run();
    });
    return () => {
      live = false;
      off();
    };
  }, [api, project, worktree, file]);
  if (diff.kind === 'loading') return <LoadingState>Loading the diff of {file}.</LoadingState>;
  if (diff.kind === 'failed')
    return <ErrorState>Could not read the diff: {diff.message}</ErrorState>;
  if (!diff.value.ok) return <ErrorState>{REFUSED[diff.value.reason]}</ErrorState>;
  const d = diff.value;
  return (
    <section aria-label={`Diff of ${file}`}>
      <h3 className={styles.diffFile}>{d.path}</h3>
      {d.binary && <EmptyState>Binary file.</EmptyState>}
      {d.truncated && <Notice>The diff is cut at {d.maxBytes} bytes.</Notice>}
      {/* Text only: React escapes it; no markup from a diff is ever interpreted. */}
      <CodeBlock diff data-testid="diff" className={styles.diff}>
        {d.diff}
      </CodeBlock>
    </section>
  );
}

/** Each worktree with its task, branch and PR; its changed files and one file's diff. */
export function WorktreesView({ api, project }: ViewProps) {
  const [open, setOpen] = useState<string | null>(null);
  const { refused, launch } = useLaunch(api, project);
  const state = useRead(
    api,
    project,
    async () => {
      const items: CallResponse<'worktrees.list'>['items'] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 50; i++) {
        const page = await api.call('worktrees.list', { cursor, limit: 200 }, project);
        items.push(...page.items);
        if (page.cursor === null) break;
        cursor = page.cursor;
      }
      return items;
    },
    ['board', 'orchestrator'],
  );
  return (
    <Frame
      title="worktrees"
      state={state}
      isEmpty={(items) => items.length === 0}
      emptyText="No worktree is registered."
    >
      {(all) => {
        const isTask = (w: (typeof all)[number]) => w.taskId !== null && !w.main;
        // Task worktrees first; the parent checkout and the build scratch folders after them.
        const items = [...all.filter(isTask), ...all.filter((w) => !isTask(w))];
        return (
          <>
            {refused && <ErrorState>{refused}</ErrorState>}
            <List aria-label="Worktrees">
              {items.map((w) => (
                <ListRow
                  key={w.path}
                  selected={open === w.path}
                  detail={open === w.path && <Changes api={api} project={project} path={w.path} />}
                >
                  <Button
                    variant="ghost"
                    data-nav
                    aria-expanded={open === w.path}
                    onClick={() => setOpen(open === w.path ? null : w.path)}
                    className={styles.path}
                  >
                    {w.path}
                  </Button>
                  <span>task {w.taskId ?? 'none'}</span>
                  <span className="visually-hidden">, </span>
                  <span className={styles.branch}>branch {w.branch ?? 'detached'}</span>
                  <span className="visually-hidden">, </span>
                  <span>{w.pr ? `PR #${w.pr.number} (${w.pr.state})` : 'no PR'}</span>
                  {!isTask(w) && <RowMeta>{w.main ? 'parent checkout' : 'not a task'}</RowMeta>}
                  <Button
                    variant="ghost"
                    onClick={() => void launch('worktrees.openInEditor', { worktree: w.path })}
                  >
                    Open in editor
                    <span className="visually-hidden"> {w.path}</span>
                  </Button>
                </ListRow>
              ))}
            </List>
          </>
        );
      }}
    </Frame>
  );
}

// ── Settings ─────────────────────────────────────────────────────────────────

/** The transcripts of the machine, the loadout switches, then the project's configuration files as text, which nothing changes. */
export function SettingsView(props: ViewProps) {
  return (
    <>
      <TranscriptsSection key={`transcripts:${props.project}`} {...props} />
      <LoadoutSection key={props.project} {...props} />
      <ConfigFiles {...props} />
    </>
  );
}

function ConfigFiles({ api, project }: ViewProps) {
  const state = useRead(api, project, () => api.call('config.files', {}, project), [
    'board',
    'decisions',
    'orchestrator',
  ]);
  return (
    <Frame
      title="settings"
      state={state}
      isEmpty={(r) => !r.ok || r.files.every((f) => !f.present)}
      emptyText="The project has no configuration files."
    >
      {(r) =>
        r.ok && (
          <div>
            {r.files
              .filter((f) => f.present)
              .map((f) => (
                <Card key={f.name} aria-label={f.name}>
                  <h3>{f.name}</h3>
                  <KeyValueList
                    items={[
                      { key: 'access', label: 'Access', value: 'read-only' },
                      {
                        key: 'shown',
                        label: 'Shown',
                        value: f.truncated ? `the first ${r.maxBytes} bytes` : 'the whole file',
                      },
                    ]}
                  />
                  {f.truncated && <Notice>The file is cut at {r.maxBytes} bytes.</Notice>}
                  <CodeBlock>{f.text}</CodeBlock>
                </Card>
              ))}
          </div>
        )
      }
    </Frame>
  );
}
