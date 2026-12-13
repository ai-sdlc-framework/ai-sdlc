import { useState, useSyncExternalStore } from 'react';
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
import { MENU_ENTRIES, type MenuEntry } from './menu.js';
import type { ProjectRow, ServiceStore, ViewApi } from './service.js';
import { ProjectView } from './views/index.js';
import styles from './App.module.css';

function ProjectList(props: {
  projects: ProjectRow[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  if (props.projects.length === 0)
    return <EmptyState>No project is registered with the service.</EmptyState>;
  return (
    <ul aria-label="Projects" className={styles.projects}>
      {props.projects.map((p) => (
        <li key={p.id}>
          <MenuItem
            semantics="pressed"
            selected={props.selected === p.id}
            onClick={() => props.onSelect(p.id)}
          >
            <strong>{p.id}</strong>
            {!p.available && <em> (not available)</em>}
          </MenuItem>
          {p.counts && (
            <span className={styles.counts} data-testid={`counts-${p.id}`}>
              <StatusBadge status="waiting">{p.counts.waiting} waiting</StatusBadge>
              <span className="visually-hidden">, </span>
              <StatusBadge status="running">{p.counts.running} running</StatusBadge>
              <span className="visually-hidden">, </span>
              <StatusBadge status="failed">{p.counts.failed} failed</StatusBadge>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function Frame(props: { project: ProjectRow; api: ViewApi }) {
  const [entry, setEntry] = useState<MenuEntry>(MENU_ENTRIES[0]);
  return (
    <>
      <MenuColumn aria-label={`Menu of ${props.project.id}`}>
        <SidebarHeading>{props.project.id}</SidebarHeading>
        <ul className={styles.menu}>
          {MENU_ENTRIES.map((e) => (
            <li key={e}>
              <MenuItem selected={e === entry} onClick={() => setEntry(e)}>
                {e}
              </MenuItem>
            </li>
          ))}
        </ul>
      </MenuColumn>
      <ContentPane aria-label={entry}>
        <h2 className={styles.heading}>{entry}</h2>
        {props.project.available ? (
          <ProjectView entry={entry} api={props.api} project={props.project.id} />
        ) : (
          <ErrorState>This project is not available: its folder no longer exists.</ErrorState>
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
  const project = snap.projects.find((p) => p.id === selected) ?? null;
  const { status } = snap;
  const showProjects = status.kind !== 'unsupported' && status.kind !== 'not-installed';
  return (
    <AppShell
      title="AI-SDLC"
      actions={<ThemeMenu />}
      status={
        <>
          {status.kind === 'connecting' && (
            <ConnectionStatus state="connecting">Connecting to the local service.</ConnectionStatus>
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
        <Sidebar aria-label="Projects sidebar">
          <SidebarHeading>Projects</SidebarHeading>
          <ProjectList projects={snap.projects} selected={selected} onSelect={setSelected} />
        </Sidebar>
      )}
      {project ? (
        <Frame key={project.id} project={project} api={store.api} />
      ) : (
        <ContentPane aria-label="Welcome">
          <RowMeta>Select a project to open its menu.</RowMeta>
        </ContentPane>
      )}
    </AppShell>
  );
}
