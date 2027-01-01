import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AppShell,
  Button,
  ConnectionStatus,
  ContentPane,
  EmptyState,
  ErrorState,
  MenuColumn,
  MenuItem,
  Sidebar,
  SidebarHeading,
  StatusBadge,
  ThemeMenu,
} from './design/index.js';
import { WaitingHome } from './home/WaitingHome.js';
import { heldPrFocusId } from './home/notices.js';
import { useWaiting, type WaitingItem } from './home/waiting.js';
import {
  ariaKeys,
  bindingById,
  keepsSingleKeys,
  yieldsToScrollRegion,
  keyLabel,
  matchBinding,
  projectBinding,
  viewBinding,
  type Action,
} from './keys/bindings.js';
import {
  detailBackLink,
  focusListRow,
  focusPane,
  landFocus,
  moveRow,
  planTaskRow,
  useRovingFocus,
  type Landing,
} from './keys/panes.js';
import { Palette } from './keys/Palette.js';
import { PALETTE_EVENT, type Target } from './keys/targets.js';
import { ShortcutSheet } from './keys/ShortcutSheet.js';
import { MENU_ENTRIES, type MenuEntry } from './menu.js';
import {
  BackContext,
  BackLink,
  HeaderSlotContext,
  NavContext,
  WaitingContext,
  backStepFor,
  type BackStep,
  type NavigateFn,
} from './nav.js';
import { ADD_PROJECT, ProjectRail } from './Rail.js';
import { pickFolder as defaultPickFolder } from './pick-folder.js';
import type { ProjectRow, ServiceStore, ViewApi } from './service.js';
import { restartApp as defaultRestartApp } from './restart.js';
import { UpdateNotice } from './UpdateNotice.js';
import { AttachedTerminal, useAttachedTerminal, type Attach } from './views/attached-terminal.js';
import { useSessionsRead } from './views/ControlViews.js';
import { SessionsContext, runningSessions } from './views/sessions.js';
import { ProjectView } from './views/index.js';
import type { CreateTerm } from './views/xterm-term.js';
import { ZOOM_EVENT, hasNativeMenu, zoomBy, type ZoomStep } from './zoom.js';
import { cx } from './design/components/cx.js';
import styles from './App.module.css';
import navStyles from './nav.module.css';

/** How long a message of the add flow stays. */
const TOAST_MS = 6000;

/** One count of a project row: a status dot and the number, with the words for a screen reader. */
function Chip(props: { n: number; word: string; status: 'waiting' | 'running' | 'failed' }) {
  if (props.n === 0) return null;
  return (
    <span className={styles.chip} title={props.word}>
      <span className={styles.chipDot} data-status={props.status} aria-hidden="true" />
      {props.n}
      <span className="visually-hidden"> {props.word}</span>
    </span>
  );
}

function AddProjectEntry(props: { onAdd: () => void }) {
  return (
    <Button variant="ghost" data-nav onClick={props.onAdd}>
      + {ADD_PROJECT}
    </Button>
  );
}

function ProjectList(props: {
  projects: ProjectRow[];
  selected: string | null;
  waiting: number;
  onHome: () => void;
  onSelect: (id: string, entry?: MenuEntry) => void;
  onAdd: () => void;
}) {
  if (props.projects.length === 0)
    return (
      <>
        <EmptyState>No projects yet.</EmptyState>
        <AddProjectEntry onAdd={props.onAdd} />
      </>
    );
  return (
    <>
      <ProjectListRows {...props} />
      <AddProjectEntry onAdd={props.onAdd} />
    </>
  );
}

function ProjectListRows(props: {
  projects: ProjectRow[];
  selected: string | null;
  waiting: number;
  onHome: () => void;
  onSelect: (id: string, entry?: MenuEntry) => void;
}) {
  return (
    <ul aria-label="Projects" className={styles.projects}>
      <li>
        <MenuItem
          semantics="pressed"
          data-nav
          selected={props.selected === null}
          onClick={props.onHome}
        >
          <span className={styles.rowLine}>
            <span className={styles.grow}>Waiting for you</span>
            {props.waiting > 0 ? (
              <StatusBadge status="waiting">{props.waiting}</StatusBadge>
            ) : (
              <span className={styles.chip}>0</span>
            )}
          </span>
        </MenuItem>
      </li>
      {props.projects.map((p, i) => {
        const key = projectBinding(i);
        const c = p.counts;
        return (
          <li key={p.id}>
            <MenuItem
              semantics="pressed"
              data-nav
              selected={props.selected === p.id}
              aria-disabled={p.available ? undefined : true}
              aria-keyshortcuts={p.available && key ? ariaKeys(key) : undefined}
              tooltip={p.available ? p.id : `${p.id}: the project folder no longer exists`}
              onClick={p.available ? () => props.onSelect(p.id) : undefined}
            >
              <span className={styles.rowLine}>
                <strong className={cx(styles.projectId, styles.grow)}>{p.id}</strong>
                {!p.available ? (
                  <span className={styles.chip}>unavailable</span>
                ) : (
                  c && (
                    <span className={styles.counts} data-testid={`counts-${p.id}`}>
                      <Chip n={c.waiting} word="waiting" status="waiting" />
                      <Chip n={c.running} word="running" status="running" />
                      <Chip n={c.failed} word="failed" status="failed" />
                      {c.notices !== undefined && (
                        <Chip n={c.notices} word="for you" status="waiting" />
                      )}
                    </span>
                  )
                )}
                {p.available && key && <span className={styles.key}>{keyLabel(key)}</span>}
              </span>
            </MenuItem>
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
  back: BackStep | null;
  onBack: () => void;
  onEntry: (e: MenuEntry) => void;
}) {
  const { entry } = props;
  const sessions = useSessionsRead(props.api, props.project.id, props.project.available);
  const running = sessions.load.kind === 'ready' ? runningSessions(sessions.load.value) : [];
  const { attached, attach } = useAttachedTerminal()!;
  const [slotted, setSlotted] = useState(false);
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null);
  const backSlot = useMemo(
    () => ({ step: props.back, onBack: props.onBack, claim: setSlotted }),
    [props.back, props.onBack],
  );
  return (
    <BackContext.Provider value={backSlot}>
      <HeaderSlotContext.Provider value={headSlot}>
        <SessionsContext.Provider value={sessions}>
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
                      hint={key && keyLabel(key)}
                      aria-keyshortcuts={key && ariaKeys(key)}
                      tooltip={e}
                      onClick={() => props.onEntry(e)}
                    >
                      {e}
                    </MenuItem>
                    {e === 'Sessions' && running.length > 0 && (
                      <ul aria-label="Running sessions" className={styles.submenu}>
                        {running.map(({ entry: { name } }) => {
                          const shown =
                            entry === 'Sessions' &&
                            attached?.project === props.project.id &&
                            attached.session === name;
                          return (
                            <li key={name}>
                              <MenuItem
                                data-nav
                                selected={shown}
                                aria-current={shown ? 'true' : undefined}
                                className={styles.sessionItem}
                                tooltip={name}
                                onClick={() => {
                                  attach(props.project.id, name);
                                  props.onEntry('Sessions');
                                }}
                              >
                                {name}
                              </MenuItem>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </MenuColumn>
          <ContentPane aria-label={entry} id="content" data-pane="list">
            {props.back && !slotted && <BackLink step={props.back} onBack={props.onBack} />}
            <div className={styles.headingRow}>
              <h2 className={styles.heading}>{entry}</h2>
              <div ref={setHeadSlot} className={styles.headingActions} />
            </div>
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
        </SessionsContext.Provider>
      </HeaderSlotContext.Provider>
    </BackContext.Provider>
  );
}

export function App({
  store,
  initialProject = null,
  pickFolder = defaultPickFolder,
  createTerm,
  restartApp = defaultRestartApp,
  appStamp,
}: {
  store: ServiceStore;
  /** Opens the native folder picker; resolves to the chosen folder, or null when cancelled. */
  pickFolder?: () => Promise<string | null>;
  /** The project that is open at first; the gallery uses it to show a view. */
  initialProject?: string | null;
  /** The terminal emulator; tests replace it. */
  createTerm?: CreateTerm;
  /** Starts the app again, into the build on disk. */
  restartApp?: () => void;
  /** The stamp of this build; tests replace it. */
  appStamp?: string;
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
  const [railOpen, setRailOpen] = useState(false);
  const [back, setBack] = useState<BackStep | null>(null);
  const [toast, setToast] = useState<string | null>(null);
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

  // Where focus lands in the view a navigation opens; the next navigation drops it.
  const landing = useRef<Landing | null>(null);
  useEffect(() => {
    const find = landing.current;
    landing.current = null;
    if (find) return landFocus(find);
  }, [openNonce]);

  const openProject = useCallback((id: string, to: MenuEntry = MENU_ENTRIES[0]) => {
    setBack(null);
    setSelected(id);
    setEntry(to);
    setFocusId(null);
    setOpenNonce((n) => n + 1);
  }, []);

  const openItem = useCallback((item: WaitingItem) => {
    setBack(null);
    setSelected(item.project);
    setEntry(item.kind === 'decision' ? 'Decisions' : 'Tasks');
    setFocusId(
      item.kind === 'held-pr' ? heldPrFocusId(Number(item.id.replace(/\D/g, ''))) : item.id,
    );
    setOpenNonce((n) => n + 1);
  }, []);

  // Choosing in the sidebar can replace the sidebar and its focused row, so focus the content.
  const chooseProject = useCallback(
    (id: string, to?: MenuEntry) => {
      openProject(id, to);
      setListNonce((n) => n + 1);
    },
    [openProject],
  );
  const goHome = useCallback(() => {
    setBack(null);
    setSelected(null);
    setListNonce((n) => n + 1);
  }, []);

  // A message of the add flow stays a few seconds, then goes.
  useEffect(() => {
    if (toast === null) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const addProject = useCallback(async () => {
    let folder: string | null;
    try {
      folder = await pickFolder();
    } catch {
      setToast('The folder picker could not be opened.');
      return;
    }
    if (folder === null) return;
    try {
      const r = await store.addProject(folder);
      if (!r.ok) {
        setToast(r.reason);
        return;
      }
      openProject(r.project.id);
      setToast(r.added ? `Added ${r.project.id}.` : `${r.project.id} is already in the list.`);
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'The project could not be added.');
    }
  }, [pickFolder, store, openProject]);
  const addProjectRef = useRef(addProject);
  addProjectRef.current = addProject;

  const attachRef = useRef<Attach>(null);
  const goTo = useCallback((t: Target) => {
    if (t.kind === 'command') {
      void addProjectRef.current();
      return;
    }
    if (t.kind === 'session') attachRef.current?.(t.project, t.id);
    setBack(null);
    setSelected(t.project);
    setEntry(t.entry);
    setFocusId(t.focusId);
    setOpenNonce((n) => n + 1);
    if (t.focusId === null) setListNonce((n) => n + 1);
  }, []);

  // The one back step: opening an item in its own view leaves it; Esc or the link returns.
  const where = useRef({ project: selected, entry });
  where.current = { project: selected, entry };
  const backRef = useRef(back);
  backRef.current = back;
  const navigate = useCallback<NavigateFn>((to, from) => {
    const here = where.current;
    if (here.project === null) return;
    setBack(backStepFor({ project: here.project, entry: here.entry, row: to.focusId }, from));
    landing.current = detailBackLink;
    setEntry(to.entry);
    setFocusId(to.focusId);
    setOpenNonce((n) => n + 1);
  }, []);
  const goBack = useCallback(() => {
    const step = backRef.current;
    if (!step) return;
    setBack(null);
    setSelected(step.project);
    setEntry(step.entry);
    setFocusId(step.focusId);
    setOpenNonce((n) => n + 1);
    if (step.entry === 'Plans' && step.focusId !== null)
      landing.current = planTaskRow(step.focusId, step.row);
    else setListNonce((n) => n + 1);
  }, []);
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;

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
          setBack(null);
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
        // A warning opens nothing, so the key passes over it.
        const items = waiting.items.filter((i) => i.kind !== 'warning');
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
      case 'rail':
        setRailOpen((v) => !v);
        break;
      case 'back':
        goBackRef.current();
        break;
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
        focusListRow();
        break;
    }
  };
  const runRef = useRef(run);
  runRef.current = run;
  const waitingNav = {
    ids: waiting.items.filter((i) => i.kind !== 'warning').map((i) => i.id),
    next: () => runRef.current({ kind: 'next-waiting' }),
  };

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
      if (b.action.kind === 'back') return; // handled in the capture listener below
      if (b.action.kind === 'zoom' && hasNativeMenu()) return;
      e.preventDefault();
      runRef.current(b.action);
    };
    // Esc goes back before an open detail takes it; a field, dialog or menu keeps its own Esc.
    const onBackKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !backRef.current) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (keepsSingleKeys(e.target)) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      e.stopPropagation();
      goBackRef.current();
    };
    const onPalette = () => runRef.current({ kind: 'palette' });
    const onZoom = (e: Event) => zoomBy((e as CustomEvent<ZoomStep>).detail);
    document.addEventListener('keydown', onKey);
    document.addEventListener('keydown', onBackKey, true);
    window.addEventListener(ZOOM_EVENT, onZoom);
    window.addEventListener(PALETTE_EVENT, onPalette);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('keydown', onBackKey, true);
      window.removeEventListener(ZOOM_EVENT, onZoom);
      window.removeEventListener(PALETTE_EVENT, onPalette);
    };
  }, []);

  // The attached terminal outlives the views and the waiting list, not a change of project.
  const keepsTerminal = (id: string) =>
    (selected === null || selected === id) && snap.projects.some((p) => p.id === id && p.available);

  return (
    <AttachedTerminal
      api={store.api}
      keeps={keepsTerminal}
      createTerm={createTerm}
      attachRef={attachRef}
    >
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
      {toast !== null && (
        <div role="status" className={styles.toast} data-testid="toast">
          {toast}
        </div>
      )}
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
        actions={
          <>
            <Button
              variant="ghost"
              aria-keyshortcuts={ariaKeys(bindingById('palette'))}
              onClick={() => runRef.current({ kind: 'palette' })}
            >
              Go to anything <kbd>{keyLabel(bindingById('palette'))}</kbd>
            </Button>
            <Button
              variant="ghost"
              aria-keyshortcuts={ariaKeys(bindingById('help'))}
              onClick={() => runRef.current({ kind: 'help' })}
            >
              Shortcuts <kbd>{keyLabel(bindingById('help'))}</kbd>
            </Button>
            <ThemeMenu />
          </>
        }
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
              <ConnectionStatus state="connected" title={`Contract ${status.contractVersion}`}>
                Connected to the control service {status.serviceVersion}.
              </ConnectionStatus>
            )}
            {snap.update && (
              <UpdateNotice update={snap.update} restart={restartApp} appStamp={appStamp} />
            )}
          </>
        }
      >
        {showProjects && project && !railOpen && snap.projects.length > 0 && (
          <Sidebar
            aria-label="Projects sidebar"
            className={navStyles.railBar}
            data-pane="projects"
            tabIndex={-1}
          >
            <ProjectRail
              projects={snap.projects}
              selected={selected}
              waiting={waiting.items.length}
              onHome={goHome}
              onSelect={(id) => chooseProject(id, entry)}
              onExpand={() => setRailOpen(true)}
              onAddProject={() => void addProject()}
            />
          </Sidebar>
        )}
        {showProjects && (!project || railOpen || snap.projects.length === 0) && (
          <Sidebar aria-label="Projects sidebar" data-pane="projects" tabIndex={-1}>
            <SidebarHeading>Projects</SidebarHeading>
            <ProjectList
              projects={snap.projects}
              selected={selected}
              waiting={waiting.items.length}
              onHome={goHome}
              onSelect={chooseProject}
              onAdd={() => void addProject()}
            />
            {project && (
              <Button variant="ghost" data-nav onClick={() => setRailOpen(false)}>
                « Collapse
              </Button>
            )}
          </Sidebar>
        )}
        {project ? (
          <NavContext.Provider value={navigate}>
            <WaitingContext.Provider value={waitingNav}>
              <Frame
                key={project.id}
                project={project}
                api={store.api}
                entry={entry}
                focusId={focusId}
                openNonce={openNonce}
                back={back}
                onBack={goBack}
                onEntry={(e) => {
                  setBack(null);
                  setEntry(e);
                  setFocusId(null);
                }}
              />
            </WaitingContext.Provider>
          </NavContext.Provider>
        ) : (
          <ContentPane aria-label="Waiting for you" id="content" data-pane="list">
            <h2 className={styles.heading}>Waiting for you</h2>
            <WaitingHome
              items={waiting.items}
              loading={waiting.loading}
              onOpen={openItem}
              noProjects={showProjects && snap.projects.length === 0 && status.kind === 'connected'}
              onAddProject={() => void addProject()}
            />
          </ContentPane>
        )}
      </AppShell>
    </AttachedTerminal>
  );
}
