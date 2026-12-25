/**
 * `cli-hierarchy loadout [set <role> ...]` (AISDLC-1740): show and change what each role's sessions
 * load. `set` writes the `sessions` section of `<board>/config.json` and records who did it; with
 * `--apply` it restarts the sessions that run the old set.
 */

import {
  buildCatalogue,
  changedSettings,
  describeLoadout,
  findPlugin,
  findServer,
  LOADOUT_ROLES,
  loadoutDeps,
  readSessionsSection,
  REQUIRED_PLUGIN,
  resolveSettings,
  writeRoleLoadout,
  type LoadoutChange,
} from '../hierarchy/loadout.js';
import { hierarchyApplyLoadout, staleLoadoutSessions } from '../hierarchy/restart.js';
import { readRosterChecked } from '../hierarchy/roster.js';
import type { HierarchyDeps, HierarchyRole, RoleLoadout } from '../hierarchy/types.js';

export const LOADOUT_USAGE = `Usage:
  cli-hierarchy loadout
  cli-hierarchy loadout set <planner|dispatch|executor> [--mcp <name>=on|off]...
      [--plugin <name>=on|off]... [--connectors on|off] [--apply] [--wait <sec>]
`;

interface SetRequest {
  role: HierarchyRole;
  changes: LoadoutChange[];
  apply: boolean;
  waitSec?: number;
}

function onOff(value: string, flag: string): boolean {
  if (value === 'on' || value === 'off') return value === 'on';
  throw new Error(`${flag} takes on or off (got '${value}')`);
}

/** Parse the arguments after `loadout set`; repeated `--mcp` and `--plugin` all apply. */
function parseSet(args: readonly string[]): SetRequest {
  const changes: LoadoutChange[] = [];
  let role: HierarchyRole | undefined;
  let apply = false;
  let waitSec: number | undefined;
  for (let i = 0; i < args.length; i++) {
    const token = args[i] as string;
    const value = (): string => {
      const v = args[++i];
      if (v === undefined) throw new Error(`${token} needs a value`);
      return v;
    };
    if (token === '--apply') apply = true;
    else if (token === '--board-dir') value();
    else if (token === '--wait') {
      waitSec = Number(value());
      if (!Number.isInteger(waitSec) || waitSec < 0) {
        throw new Error('--wait must be a whole number of seconds');
      }
    } else if (token === '--connectors') {
      changes.push({ kind: 'connectors', on: onOff(value(), token) });
    } else if (token === '--mcp' || token === '--plugin') {
      const pair = value();
      const at = pair.lastIndexOf('=');
      if (at < 1) throw new Error(`${token} takes <name>=on|off (got '${pair}')`);
      changes.push({
        kind: token === '--mcp' ? 'mcp' : 'plugin',
        name: pair.slice(0, at),
        on: onOff(pair.slice(at + 1), token),
      });
    } else if (!role && !token.startsWith('--')) {
      const named = token === 'dispatch' ? 'operator-dispatch' : (token as HierarchyRole);
      if (!LOADOUT_ROLES.includes(named)) {
        throw new Error(`unknown role '${token}' (roles: ${LOADOUT_ROLES.join(', ')})`);
      }
      role = named;
    } else throw new Error(`unknown argument '${token}'`);
  }
  if (!role) throw new Error('set needs a role');
  if (changes.length === 0 && !apply) throw new Error('set needs a change or --apply');
  return { role, changes, apply, ...(waitSec === undefined ? {} : { waitSec }) };
}

/** What one role's next session loads, and what its running sessions were started with. */
function showRole(deps: HierarchyDeps, role: HierarchyRole, settings: RoleLoadout): void {
  const inputs = loadoutDeps(deps);
  deps.log(`${role}: ${describeLoadout(settings)}`);
  const catalogue = buildCatalogue(inputs, settings.plugins);
  const named = settings.mcpServers?.map((n) => findServer(catalogue, n)?.name ?? n);
  const own = (plugin: string | undefined): boolean =>
    catalogue.plugins.some((p) => p.id === plugin && p.name === REQUIRED_PLUGIN);
  const servers = catalogue.servers.map((s) => {
    const on = own(s.plugin) || (named ? named.includes(s.name) : s.defaultOn);
    return `${s.name}=${on ? 'on' : 'off'}`;
  });
  deps.log(`  mcp servers: ${servers.join(', ') || 'none found'}`);
  const overrides = Object.entries(settings.plugins ?? {}).map(
    ([name, on]) => [findPlugin(catalogue, name)?.id ?? name, on] as const,
  );
  const plugins = catalogue.plugins.map((p) => {
    const on =
      p.name === REQUIRED_PLUGIN || (overrides.find(([id]) => id === p.id)?.[1] ?? p.defaultOn);
    return `${p.id}=${on ? 'on' : 'off'}`;
  });
  deps.log(`  plugins: ${plugins.join(', ') || 'none found'}`);
  const connectors = settings.mcpServers
    ? false
    : (settings.connectors ?? catalogue.connectorsDefaultOn);
  deps.log(`  connectors: ${connectors ? 'on' : 'off'}`);
  resolveSettings(inputs, role, settings); // Say now what would stop the next start.
  const stale = new Set(staleLoadoutSessions(deps, role).map((e) => e.name));
  for (const e of readRosterChecked(deps.boardDir).roster.sessions) {
    if (e.role !== role) continue;
    deps.log(
      `  running ${e.name}: ${describeLoadout(e.loadout)}${stale.has(e.name) ? ' (old set)' : ''}`,
    );
  }
}

/**
 * Run `loadout`. `args` is everything after the subcommand; `caller` is the roster session that
 * called, when one did. Returns the exit code.
 */
export async function runLoadoutCommand(
  args: readonly string[],
  deps: HierarchyDeps,
  caller: { name: string; role: string } | null | undefined,
): Promise<number> {
  const fail = (message: string, code: number): number => {
    process.stderr.write(`cli-hierarchy loadout: ${message}\n`);
    return code;
  };
  if (args[0] !== 'set') {
    const section = readSessionsSection(deps.boardDir);
    let exit = 0;
    for (const role of LOADOUT_ROLES) {
      try {
        showRole(deps, role, section[role] ?? {});
      } catch (err) {
        exit = fail((err as Error).message, 1);
      }
    }
    return exit;
  }

  if (caller?.role === 'executor' || deps.env.AI_SDLC_HIERARCHY_ROLE === 'executor') {
    return fail('an executor session cannot run set; ask the planner or the operator', 1);
  }
  let request: SetRequest;
  try {
    request = parseSet(args.slice(1));
  } catch (err) {
    return fail(`${(err as Error).message}\n\n${LOADOUT_USAGE}`, 2);
  }
  const { role, changes, apply } = request;

  if (changes.length > 0) {
    const current = readSessionsSection(deps.boardDir)[role] ?? {};
    const { next, notes } = changedSettings(loadoutDeps(deps), role, current, changes);
    writeRoleLoadout(deps.boardDir, role, next, {
      at: deps.now().toISOString(),
      by: caller?.name ?? `operator:${deps.env.USER ?? 'unknown'}`,
      changes,
    });
    for (const note of notes) deps.log(`note: ${note}`);
    deps.log(`${role}: ${describeLoadout(next)}`);
  }

  if (!apply) {
    const stale = staleLoadoutSessions(deps, role).map((e) => e.name);
    deps.log(
      stale.length > 0
        ? `still running the old set: ${stale.join(', ')} (restart them with --apply)`
        : `no running ${role} session has the old set`,
    );
    return 0;
  }
  const result = await hierarchyApplyLoadout(
    role,
    {
      ...(request.waitSec === undefined ? {} : { waitSec: request.waitSec }),
      ...(caller ? { callerName: caller.name } : {}),
    },
    deps,
  );
  deps.log(
    JSON.stringify({
      restarted: result.restarted.map((r) => r.name),
      deferred: result.deferred,
      skipped: result.skipped,
      failed: result.failed,
    }),
  );
  return result.failed.length === 0 ? 0 : 1;
}
