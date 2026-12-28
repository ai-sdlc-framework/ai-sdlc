import { useEffect, useState } from 'react';
import { str, rec } from '../views/DecisionsView.js';
import { readSessions, runningSessions } from '../views/sessions.js';
import { MENU_ENTRIES, type MenuEntry } from '../menu.js';
import type { ProjectRow, ViewApi } from '../service.js';

/** The window event the native menu item raises to open the palette. */
export const PALETTE_EVENT = 'ai-sdlc-palette';

/** What the palette can go to (AISDLC-1604). Navigation only. */
export type TargetKind =
  'command' | 'project' | 'view' | 'session' | 'decision' | 'rfc' | 'task' | 'issue';

export interface Target {
  key: string;
  kind: TargetKind;
  /** Shown in monospace and matched first. */
  id: string;
  title: string;
  project: string;
  entry: MenuEntry;
  /** The item whose detail opens; absent for a project or a view. */
  focusId: string | null;
}

export const KIND_LABEL: Record<TargetKind, string> = {
  command: 'Command',
  project: 'Project',
  view: 'View',
  session: 'Session',
  decision: 'Decision',
  rfc: 'RFC',
  task: 'Task',
  issue: 'Issue',
};

/** The kinds that are read from the service when the palette opens. */
export const ITEM_KINDS = ['session', 'decision', 'rfc', 'task', 'issue'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

const LIMIT = 200;
export const MAX_RESULTS = 50;

/** Exact id first, then id prefix, then id substring, then title substring; others do not match. */
export function rank(targets: readonly Target[], query: string): Target[] {
  const q = query.trim().toLowerCase();
  if (q === '') return targets.slice(0, MAX_RESULTS);
  const scored: { t: Target; score: number; at: number }[] = [];
  targets.forEach((t, at) => {
    const id = t.id.toLowerCase();
    let score = -1;
    if (id === q) score = 0;
    else if (id.startsWith(q)) score = 1;
    else if (id.includes(q)) score = 2;
    else if (t.title.toLowerCase().includes(q)) score = 3;
    if (score >= 0) scored.push({ t, score, at });
  });
  scored.sort((a, b) => a.score - b.score || a.at - b.at);
  return scored.slice(0, MAX_RESULTS).map((s) => s.t);
}

/** The one command of the palette: it opens the folder picker to add a project. */
export const ADD_PROJECT_TARGET: Target = {
  key: 'command/add-project',
  kind: 'command',
  id: 'Add project…',
  title: 'Add a project folder',
  project: '',
  entry: MENU_ENTRIES[0],
  focusId: null,
};

/** The projects and the menu entries of the current project: always known, never loaded. */
export function fixedTargets(projects: ProjectRow[], current: string | null): Target[] {
  const out: Target[] = projects.map((p) => ({
    key: `project/${p.id}`,
    kind: 'project',
    id: p.id,
    title: p.available ? 'Project' : 'Project (not available)',
    project: p.id,
    entry: MENU_ENTRIES[0],
    focusId: null,
  }));
  out.push(ADD_PROJECT_TARGET);
  if (current)
    for (const entry of MENU_ENTRIES)
      out.push({
        key: `view/${current}/${entry}`,
        kind: 'view',
        id: entry,
        title: `View of ${current}`,
        project: current,
        entry,
        focusId: null,
      });
  return out;
}

const item = (
  kind: ItemKind,
  project: string,
  id: string,
  title: string,
  entry: MenuEntry,
): Target => ({ key: `${kind}/${project}/${id}`, kind, id, title, project, entry, focusId: id });

type Reader = (api: ViewApi, project: string) => Promise<Target[]>;

/** The calls are the ones the views and the waiting list already make; none is new. */
const READERS: Record<ItemKind, Reader> = {
  // A session has no detail to open: going to it attaches it in the Sessions view.
  session: async (api, project) =>
    runningSessions(await readSessions(api, project)).map(({ entry }) => ({
      ...item('session', project, entry.name, `Running ${entry.role}`, 'Sessions'),
      focusId: null,
    })),
  decision: async (api, project) => {
    const r = await api.call('decisions.list', { limit: LIMIT }, project);
    return r.items.map((d) =>
      item(
        'decision',
        project,
        d.metadata.id,
        str(rec(d.spec).summary) ?? '(no summary)',
        'Decisions',
      ),
    );
  },
  rfc: async (api, project) => {
    const r = await api.call('rfcs.list', { limit: LIMIT }, project);
    return r.items
      .filter((x) => !/^RFC-NNNN\b/i.test(`${x.id} ${x.title}`.trim()))
      .map((x) => item('rfc', project, x.id, x.title, 'Plans'));
  },
  task: async (api, project) => {
    const r = await api.call('backlog.list', { state: 'open', limit: LIMIT }, project);
    return r.items.map((t) => item('task', project, t.id, t.title, 'Tasks'));
  },
  issue: async (api, project) => {
    const r = await api.call('hierarchy.boardItems', { state: 'failed', limit: LIMIT }, project);
    return r.items.map((i) =>
      item('issue', project, i.taskId, i.title ?? i.outcome ?? 'failed', 'Tasks'),
    );
  },
};

export interface Loaded {
  targets: Target[];
  /** Kinds whose every project answered. */
  searched: ItemKind[];
  loading: boolean;
}

/**
 * Reads the items of every available project while the palette is open. A kind whose read failed
 * for any project is not in `searched`: the palette says so instead of inventing results.
 */
export function usePaletteItems(api: ViewApi, projects: ProjectRow[], open: boolean): Loaded {
  const [state, setState] = useState<Loaded>({ targets: [], searched: [], loading: false });
  const names = projects
    .filter((p) => p.available)
    .map((p) => p.id)
    .join('\n');
  useEffect(() => {
    if (!open) return;
    let live = true;
    const list = names === '' ? [] : names.split('\n');
    setState({ targets: [], searched: [], loading: true });
    const reads = ITEM_KINDS.map(async (kind) => {
      const results = await Promise.allSettled(list.map((p) => READERS[kind](api, p)));
      if (!live) return;
      const ok = results.every((r) => r.status === 'fulfilled');
      const found = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
      setState((s) => ({
        ...s,
        targets: [...s.targets, ...found],
        searched: ok ? [...s.searched, kind] : s.searched,
      }));
    });
    void Promise.all(reads).then(() => live && setState((s) => ({ ...s, loading: false })));
    return () => {
      live = false;
    };
  }, [api, names, open]);
  return state;
}
