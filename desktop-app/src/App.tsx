import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AppShell,
  ConnectionStatus,
  ContentPane,
  EmptyState,
  ErrorState,
  MenuColumn,
  MenuItem,
  RowMeta,
  Sidebar,
  SidebarHeading,
  StatusBadge,
  ThemeMenu,
} from './design/index.js';
import { WaitingHome } from './home/WaitingHome.js';
import { useWaiting, type WaitingItem } from './home/waiting.js';
import {
  ariaKeys,
  keepsSingleKeys,
  yieldsToScrollRegion,
  keyLabel,
  matchBinding,
  projectBinding,
  viewBinding,
  type Action,
} from './keys/bindings.js';
import { focusPane, moveRow, useRovingFocus } from './keys/panes.js';
import { Palette } from './keys/Palette.js';
import { PALETTE_EVENT, type Target } from './keys/targets.js';
import { ShortcutSheet } from './keys/ShortcutSheet.js';
import { MENU_ENTRIES, type MenuEntry } from './menu.js';
import type { ProjectRow, ServiceStore, ViewApi } from './service.js';
import { ProjectView } from './views/index.js';
import { ZOOM_EVENT, hasNativeMenu, zoomBy, type ZoomStep } from './zoom.js';
import styles from './App.module.css';

function Count(props: {
  n: number;
  noun: string;
  status: 'waiting' | 'running' | 'failed';
  onOpen: () => void;
}) {
  // A zero count is not work to do: Muted Ink, no status color.
  if (props.n === 0)
    return (
      <RowMeta>
        {props.n} {props.noun}
      </RowMeta>
    );
  return (
    <button type="button" data-nav className={styles.count} onClick={props.onOpen}>
      <StatusBadge status={props.status}>
        {props.n} {props.noun}
      </StatusBadge>
    </button>
  );
}

function ProjectList(props: {
  projects: ProjectRow[];
  selected: string | null;
  waiting: number;
  onHome: () => void;
  onSelect: (id: string, entry?: MenuEntry) => void;
}) {
  if (props.projects.length === 0)
    return <EmptyState>No project is registered with the service.</EmptyState>;
  return (
    <ul aria-label="Projects" className={styles.projects}>
      <li>
        <MenuItem
          semantics="pressed"
          data-nav
          selected={props.selected === null}
          onClick={props.onHome}
        >
          Waiting for you ({props.waiting})
        </MenuItem>
      </li>
      {props.projects.map((p, i) => {
        const key = projectBinding(i);
        return (
          <li key={p.id}>
            <MenuItem
              semantics="pressed"
              data-nav
              selected={props.selected === p.id}
              hint={key && keyLabel(key)}
              aria-keyshortcuts={key && ariaKeys(key)}
              tooltip={p.id}
              onClick={() => props.onSelect(p.id)}
            >
              <strong className={styles.projectId}>{p.id}</strong>
              {!p.available && <em> (not available)</em>}
            </MenuItem>
            {p.counts && (
              <span className={styles.counts} data-testid={`counts-${p.id}`}>
                <Count
                  n={p.counts.waiting}
                  noun={p.counts.waiting === 1 ? 'decision' : 'decisions'}
                  status="waiting"
                  onOpen={() => props.onSelect(p.id, 'Decisions')}
                />
                <span className="visually-hidden">, </span>
                <Count
                  n={p.counts.running}
                  noun={p.counts.running === 1 ? 'session' : 'sessions'}
                  status="running"
                  onOpen={() => props.onSelect(p.id, 'Sessions')}
                />
                <span className="visually-hidden">, </span>
                <Count
                  n={p.counts.failed}
                  noun="failed"
                  status="failed"
                  onOpen={() => props.onSelect(p.id, 'Issues')}
                />
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Frame(props: {
  project: ProjectRow;
  api: ViewApi;
  entry: MenuEntry;
  focusId: string | null;
  openNonce: number;
  onEntry: (e: MenuEntry) => void;
}) {
  const { entry } = props;
  return (
    <>
      <MenuColumn aria-label={`Menu of ${props.project.id}`} data-pane="menu" tabIndex={-1}>
        <SidebarHeading>{props.project.id}</SidebarHeading>
        <ul className={styles.menu}>
          {MENU_ENTRIES.map((e, i) => {
            const key = viewBinding(i);
            return (
              <li key={e}>
                <MenuItem
                  data-nav
                  selected={e === entry}
                  hint={keyLabel(key)}
                  aria-keyshortcuts={ariaKeys(key)}
                  tooltip={e}
                  onClick={() => props.onEntry(e)}
                >
                  {e}
                </MenuItem>
              </li>
            );
          })}
        </ul>
      </MenuColumn>
      <ContentPane aria-label={entry} id="content" data-pane="list">
        <h2 className={styles.heading}>{entry}</h2>
        {props.project.available ? (
          <ProjectView
            key={`${entry}-${props.openNonce}`}
            entry={entry}
            api={props.api}
            project={props.project.id}
            focusId={props.focusId}
          />
        ) : (
          <ErrorState role="status">
            This project is not available: its folder no longer exists.
          </ErrorState>
        )}
      </ContentPane>
    </>
  );
}

export function App({
  store,
  initialProject = null,
}: {
  store: ServiceStore;
  /** The project that is open at first; the gallery uses it to show a view. */
  initialProject?: string | null;
}) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [selected, setSelected] = useState<string | null>(initialProject);
  const [entry, setEntry] = useState<MenuEntry>(MENU_ENTRIES[0]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [openNonce, setOpenNonce] = useState(0);
  const [listNonce, setListNonce] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [palette, setPalette] = useState(false);
  const [live, setLive] = useState('');
  const project = snap.projects.find((p) => p.id === selected) ?? null;
  const { status } = snap;
  const showProjects = status.kind !== 'unsupported' && status.kind !== 'not-installed';
  const waiting = useWaiting(store.api, snap.projects);
  useRovingFocus();

  // With one project, open it on launch (once).
  const autoOpened = useRef(initialProject !== null);
  useEffect(() => {
    if (autoOpened.current || snap.projects.length !== 1) return;
    autoOpened.current = true;
    setSelected(snap.projects[0]!.id);
  }, [snap.projects]);

  // Focus the list pane after a view or project key.
  useEffect(() => {
    if (listNonce > 0) focusPane('list');
  }, [listNonce]);

  const openProject = useCallback((id: string, to: MenuEntry = MENU_ENTRIES[0]) => {
    setSelected(id);
    setEntry(to);
    setFocusId(null);
    setOpenNonce((n) => n + 1);
  }, []);

  const openItem = useCallback((item: WaitingItem) => {
    setSelected(item.project);
    setEntry(item.kind === 'decision' ? 'Decisions' : 'Issues');
    setFocusId(item.id);
    setOpenNonce((n) => n + 1);
  }, []);

  const goTo = useCallback((t: Target) => {
    setSelected(t.project);
    setEntry(t.entry);
    setFocusId(t.focusId);
    setOpenNonce((n) => n + 1);
    if (t.focusId === null) setListNonce((n) => n + 1);
  }, []);

  const position = useRef(-1);
  const run = (action: Action) => {
    switch (action.kind) {
      case 'row':
        if (!moveRow(action.to)) {
          const pane = document.querySelector<HTMLElement>('[data-pane="list"]');
          if (pane) {
            pane.focus();
            moveRow(action.to, pane);
          }
        }
        break;
      case 'view':
        if (project) {
          setEntry(MENU_ENTRIES[action.index]!);
          setFocusId(null);
          setOpenNonce((n) => n + 1);
          setListNonce((n) => n + 1);
        }
        break;
      case 'project': {
        const p = snap.projects[action.index];
        if (p) {
          openProject(p.id, entry);
          setListNonce((n) => n + 1);
        }
        break;
      }
      case 'next-waiting': {
        const items = waiting.items;
        if (items.length === 0) {
          setLive('Nothing is waiting.');
          break;
        }
        let next = position.current + 1;
        if (next >= items.length) {
          next = 0;
          setLive('Back at the first waiting item.');
        } else setLive('');
        position.current = next;
        openItem(items[next]!);
        break;
      }
      case 'help':
        setSheet(true);
        break;
      case 'palette':
        setSheet(false);
        setPalette(true);
        break;
      case 'zoom':
        // The native menu owns the zoom accelerators inside the Tauri shell.
        if (!hasNativeMenu()) zoomBy(action.to);
        break;
      case 'leave-terminal':
        focusPane('list');
        break;
    }
  };
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const b = matchBinding(e);
      if (!b) return;
      if (b.scope === 'single') {
        if (keepsSingleKeys(e.target)) return;
        if (yieldsToScrollRegion(e.key, e.target)) return;
        if ((e.target as Element | null)?.closest?.('[role="dialog"], [role="menu"]')) return;
      }
      if (b.action.kind === 'zoom' && hasNativeMenu()) return;
      e.preventDefault();
      runRef.current(b.action);
    };
    const onPalette = () => runRef.current({ kind: 'palette' });
    const onZoom = (e: Event) => zoomBy((e as CustomEvent<ZoomStep>).detail);
    document.addEventListener('keydown', onKey);
    window.addEventListener(ZOOM_EVENT, onZoom);
    window.addEventListener(PALETTE_EVENT, onPalette);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener(ZOOM_EVENT, onZoom);
      window.removeEventListener(PALETTE_EVENT, onPalette);
    };
  }, []);

  return (
    <>
      <a
        className="skip-link"
        href="#content"
        onClick={(e) => {
          e.preventDefault();
          focusPane('list');
        }}
      >
        Skip to content
      </a>
      <div role="status" aria-live="polite" className="visually-hidden" data-testid="live">
        {live}
      </div>
      <ShortcutSheet open={sheet} onOpenChange={setSheet} />
      <Palette
        open={palette}
        onOpenChange={setPalette}
        api={store.api}
        projects={snap.projects}
        current={selected}
        onGo={goTo}
      />
      <AppShell
        title="AI-SDLC"
        actions={<ThemeMenu />}
        status={
          <>
            {status.kind === 'connecting' && (
              <ConnectionStatus state="connecting">
                Connecting to the local service.
              </ConnectionStatus>
            )}
            {(status.kind === 'not-installed' ||
              status.kind === 'unsupported' ||
              status.kind === 'reconnecting') && (
              <ConnectionStatus state="problem">{status.message}</ConnectionStatus>
            )}
            {status.kind === 'connected' && (
              <ConnectionStatus state="connected">
                Connected to service {status.serviceVersion} (contract {status.contractVersion}).
              </ConnectionStatus>
            )}
          </>
        }
      >
        {showProjects && (
          <Sidebar aria-label="Projects sidebar" data-pane="projects" tabIndex={-1}>
            <SidebarHeading>Projects</SidebarHeading>
            <ProjectList
              projects={snap.projects}
              selected={selected}
              waiting={waiting.items.length}
              onHome={() => setSelected(null)}
              onSelect={(id, to) => openProject(id, to)}
            />
          </Sidebar>
        )}
        {project ? (
          <Frame
            key={project.id}
            project={project}
            api={store.api}
            entry={entry}
            focusId={focusId}
            openNonce={openNonce}
            onEntry={(e) => {
              setEntry(e);
              setFocusId(null);
            }}
          />
        ) : (
          <ContentPane aria-label="Waiting for you" id="content" data-pane="list">
            <h2 className={styles.heading}>Waiting for you</h2>
            <WaitingHome items={waiting.items} loading={waiting.loading} onOpen={openItem} />
          </ContentPane>
        )}
      </AppShell>
    </>
  );
}
