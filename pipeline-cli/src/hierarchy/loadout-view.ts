/**
 * The loadout as the desktop app shows it (AISDLC-1742): one row per plugin and tool server, one
 * for account connectors, and the sessions still running the old set. It reads only, and builds
 * every field from names: a server's definition (command, URL, environment, headers) never leaves
 * {@link buildCatalogue}.
 */

import { loadoutRestartState } from './loadout-restart.js';
import {
  buildCatalogue,
  LOADOUT_ROLES,
  loadoutDeps,
  readSessionsSection,
  REQUIRED_PLUGIN,
  resolveSettings,
  roleState,
} from './loadout.js';
import { readDeps, type ReadTarget } from './read.js';
import { holdsInflight, isBusy, staleLoadoutSessions } from './restart.js';
import type { CommandRunner, HierarchyRole } from './types.js';

export interface LoadoutCell {
  on: boolean;
  /** Why this switch cannot be used now. */
  blocked?: string;
}

export interface LoadoutRow {
  kind: 'plugin' | 'server' | 'connectors';
  name: string;
  origin: 'user' | 'project' | 'plugin';
  /** The plugin a server comes from. */
  plugin?: string;
  /** Why the item is always on. */
  locked?: string;
  roles: Record<HierarchyRole, LoadoutCell>;
}

export interface LoadoutView {
  ok: true;
  rows: LoadoutRow[];
  /** Sessions started with a set other than the configured one. */
  old: { name: string; role: HierarchyRole; busy: boolean; pending: boolean }[];
  /** What stops a next start, and why a restart did not happen. */
  problems: string[];
}

/** The most rows one read returns. */
export const MAX_LOADOUT_ROWS = 500;

export const LOCKED_REASON = 'Always on: it holds the safety checks.';

/** The configured loadout of the project; a refusal when it cannot be read. */
export function readLoadout(
  target: ReadTarget,
  run?: CommandRunner,
): LoadoutView | { ok: false; reason: string } {
  try {
    return view(target, run);
  } catch (err) {
    // The loadout errors name files, roles and names, never their content.
    return { ok: false, reason: (err as Error).message };
  }
}

function view(target: ReadTarget, run?: CommandRunner): LoadoutView {
  const deps = readDeps(target, run);
  const inputs = loadoutDeps(deps);
  const section = readSessionsSection(deps.boardDir);
  const installed = buildCatalogue(inputs).plugins;
  // Every plugin on, so the servers of a switched-off plugin keep their row.
  const all = buildCatalogue(inputs, Object.fromEntries(installed.map((p) => [p.id, true])));
  const restarts = loadoutRestartState(deps.boardDir);
  const problems: string[] = [...restarts.notes];
  const states = LOADOUT_ROLES.map((role) => {
    const settings = section[role] ?? {};
    const state = roleState(buildCatalogue(inputs, settings.plugins), settings);
    try {
      resolveSettings(inputs, role, settings);
    } catch (err) {
      problems.push((err as Error).message);
    }
    return { role, settings, state };
  });
  const cells = (cell: (s: (typeof states)[number]) => LoadoutCell): LoadoutRow['roles'] =>
    Object.fromEntries(states.map((s) => [s.role, cell(s)])) as LoadoutRow['roles'];
  const required = new Set(installed.filter((p) => p.name === REQUIRED_PLUGIN).map((p) => p.id));

  const items: LoadoutRow[] = [
    ...installed.map((p): LoadoutRow => ({
      kind: 'plugin',
      name: p.id,
      origin: p.origin,
      ...(required.has(p.id) ? { locked: LOCKED_REASON } : {}),
      roles: cells((s) => ({ on: s.state.plugins.get(p.id) === true })),
    })),
    ...all.servers.map((s): LoadoutRow => ({
      kind: 'server',
      name: s.name,
      origin: s.origin,
      ...(s.plugin ? { plugin: s.plugin } : {}),
      ...(s.plugin && required.has(s.plugin) ? { locked: LOCKED_REASON } : {}),
      roles: cells(({ state }) => {
        const on = state.servers.get(s.name);
        return on === undefined
          ? { on: false, blocked: 'Its plugin is off for this role.' }
          : { on };
      }),
    })),
  ];
  const rows: LoadoutRow[] = items.slice(0, MAX_LOADOUT_ROWS - 1);
  if (rows.length < items.length) {
    problems.push(
      `The list is cut: ${rows.length} of ${items.length} plugins and servers are shown.`,
    );
  }
  rows.push({
    kind: 'connectors',
    name: 'Account connectors',
    origin: 'user',
    roles: cells((s) => ({ on: s.state.connectors })),
  });
  const old = LOADOUT_ROLES.flatMap((role) =>
    staleLoadoutSessions(deps, role).map((e) => ({
      name: e.name,
      role,
      busy: isBusy(deps, e) || holdsInflight(deps.boardDir, e.name) !== undefined,
      pending: restarts.pending.includes(e.name),
    })),
  );
  return { ok: true, rows, old, problems };
}
