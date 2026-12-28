/**
 * The `loadout` step of `ai-sdlc setup` (AISDLC-1783): give dispatch and executor sessions the
 * suggested set (no MCP server beyond the `ai-sdlc` one, no other plugin, no account connectors).
 * Everything goes through `cli-hierarchy loadout`, the only writer of the board's `config.json`,
 * and the names come from what it lists on this machine.
 */

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Roles setup configures, with the name `loadout set` takes. The planner is never written. */
const ROLES = [
  { role: 'operator-dispatch', arg: 'dispatch' },
  { role: 'executor', arg: 'executor' },
] as const;

/** The plugin that carries the governance hooks; `loadout` refuses to switch it off. */
const REQUIRED_PLUGIN = 'ai-sdlc';

const PLANNER_NOTE =
  'the planner is left unchanged; change it with `cli-hierarchy loadout set planner --plugin <name>=on|off --mcp <name>=on|off --connectors on|off`';
const UNDO_NOTE =
  'undo with `cli-hierarchy loadout set <dispatch|executor> --plugin <name>=on --mcp <name>=on --connectors on`';

export interface LoadoutRunResult {
  stdout: string;
  exitCode: number;
  stderr?: string;
}

export type LoadoutRunner = (projectDir: string, args: string[]) => LoadoutRunResult;

export interface LoadoutStep {
  id: 'loadout';
  status: 'done' | 'skipped';
  reason: string;
  nextAction?: string;
  details: string[];
  changed: boolean;
}

interface ListedRole {
  configured: boolean;
  /** Names that are on, as listed. */
  servers: string[];
  plugins: string[];
  connectors: boolean;
}

/** The `cli-hierarchy` bin of the installed pipeline-cli. */
export function cliHierarchyBin(
  resolve: (specifier: string) => string = (s) => import.meta.resolve(s),
): string {
  // The package exports no bin path, so it is found from an exported module in `dist/hierarchy/`.
  const bin = fileURLToPath(
    new URL('../../bin/cli-hierarchy.mjs', resolve('@ai-sdlc/pipeline-cli/webhook-secret')),
  );
  if (!existsSync(bin)) throw new Error(`cli-hierarchy not found at ${bin}`);
  return bin;
}

const onNames = (list: string): string[] =>
  list
    .split(', ')
    .filter((entry) => entry.endsWith('=on'))
    .map((entry) => entry.slice(0, -'=on'.length));

/** Read the block `cli-hierarchy loadout` prints for one role; undefined when it is not there. */
export function parseListedRole(output: string, role: string): ListedRole | undefined {
  const lines = output.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`${role}: `));
  if (start < 0) return undefined;
  const block: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('  ')) break;
    block.push(line.trim());
  }
  const value = (label: string): string | undefined =>
    block.find((l) => l.startsWith(`${label}: `))?.slice(label.length + 2);
  const servers = value('mcp servers');
  const plugins = value('plugins');
  const connectors = value('connectors');
  if (servers === undefined || plugins === undefined || connectors === undefined) return undefined;
  return {
    configured: !lines[start]!.startsWith(`${role}: default `),
    servers: onNames(servers),
    plugins: onNames(plugins),
    connectors: connectors === 'on',
  };
}

/** The `loadout set` switches that take a role from what is listed to the suggested set. */
function suggestedSwitches(listed: ListedRole): string[] {
  return [
    ...listed.plugins
      .filter((id) => id.split('@')[0] !== REQUIRED_PLUGIN)
      .flatMap((id) => ['--plugin', `${id}=off`]),
    // A plugin's servers go with the plugin, and the required plugin's server cannot be switched off.
    ...listed.servers
      .filter((name) => !name.startsWith('plugin:'))
      .flatMap((name) => ['--mcp', `${name}=off`]),
    ...(listed.connectors ? ['--connectors', 'off'] : []),
  ];
}

function failure(r: LoadoutRunResult): string {
  const text = (r.stderr?.trim() || r.stdout.trim()).split('\n')[0];
  return `exit ${r.exitCode}${text ? `: ${text}` : ''}`;
}

function skipped(reason: string): LoadoutStep {
  return {
    id: 'loadout',
    status: 'skipped',
    reason: `session loadouts were not set: ${reason}`,
    nextAction: 'fix the error above, then run `ai-sdlc setup` again',
    details: [PLANNER_NOTE],
    changed: false,
  };
}

export function loadoutStep(projectDir: string, run: LoadoutRunner): LoadoutStep {
  let listing: LoadoutRunResult;
  try {
    listing = run(projectDir, ['loadout']);
  } catch (err) {
    return skipped((err as Error).message);
  }
  if (listing.exitCode !== 0) return skipped(`\`cli-hierarchy loadout\` ${failure(listing)}`);

  const parts: string[] = [];
  let changed = false;
  let failed = false;
  for (const { role, arg } of ROLES) {
    const listed = parseListedRole(listing.stdout, role);
    if (!listed) return skipped(`\`cli-hierarchy loadout\` did not list the ${role} role`);
    if (listed.configured) {
      parts.push(`${role} already has an entry, left as is`);
      continue;
    }
    const switches = suggestedSwitches(listed);
    if (switches.length === 0) {
      parts.push(`${role} has nothing to switch off`);
      continue;
    }
    const r = run(projectDir, ['loadout', 'set', arg, ...switches]);
    if (r.exitCode === 0) {
      changed = true;
      parts.push(`${role} set to the suggested set`);
    } else {
      failed = true;
      parts.push(`${role} not set (\`loadout set\` ${failure(r)})`);
    }
  }
  return {
    id: 'loadout',
    status: changed ? 'done' : 'skipped',
    reason: parts.join('; '),
    ...(failed ? { nextAction: 'fix the error above, then run `ai-sdlc setup` again' } : {}),
    details: [PLANNER_NOTE, ...(changed ? [UNDO_NOTE] : [])],
    changed,
  };
}
