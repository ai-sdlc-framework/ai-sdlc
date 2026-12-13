import { useState, useSyncExternalStore } from 'react';
import { MENU_ENTRIES, type MenuEntry } from './menu.js';
import type { ProjectRow, ServiceStore, ViewApi } from './service.js';
import { ProjectView } from './views/index.js';

function ProjectList(props: {
  projects: ProjectRow[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  if (props.projects.length === 0) return <p>No project is registered with the service.</p>;
  return (
    <ul aria-label="Projects">
      {props.projects.map((p) => (
        <li key={p.id}>
          <button
            type="button"
            aria-pressed={props.selected === p.id}
            onClick={() => props.onSelect(p.id)}
          >
            <strong>{p.id}</strong>
            {!p.available && <em> (not available)</em>}
          </button>
          {p.counts && (
            <span data-testid={`counts-${p.id}`}>
              {' '}
              <span>{p.counts.waiting} waiting</span>, <span>{p.counts.running} running</span>,{' '}
              <span>{p.counts.failed} failed</span>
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
    <div className="frame">
      <nav aria-label={`Menu of ${props.project.id}`}>
        <ul>
          {MENU_ENTRIES.map((e) => (
            <li key={e}>
              <button
                type="button"
                aria-current={e === entry ? 'page' : undefined}
                onClick={() => setEntry(e)}
              >
                {e}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <section className="content" aria-label={entry}>
        <h2>{entry}</h2>
        {props.project.available ? (
          <ProjectView entry={entry} api={props.api} project={props.project.id} />
        ) : (
          <p role="alert">This project is not available: its folder no longer exists.</p>
        )}
      </section>
    </div>
  );
}

export function App({ store }: { store: ServiceStore }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [selected, setSelected] = useState<string | null>(null);
  const project = snap.projects.find((p) => p.id === selected) ?? null;
  const { status } = snap;
  return (
    <main>
      <h1>AI-SDLC</h1>
      {status.kind === 'connecting' && <p>Connecting to the local service.</p>}
      {(status.kind === 'not-installed' ||
        status.kind === 'unsupported' ||
        status.kind === 'reconnecting') && <p role="alert">{status.message}</p>}
      {status.kind === 'connected' && (
        <p>
          Connected to service {status.serviceVersion} (contract {status.contractVersion}).
        </p>
      )}
      {status.kind !== 'unsupported' && status.kind !== 'not-installed' && (
        <ProjectList projects={snap.projects} selected={selected} onSelect={setSelected} />
      )}
      {project && <Frame key={project.id} project={project} api={store.api} />}
    </main>
  );
}
