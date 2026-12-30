/**
 * Which copy of a name a session uses (AISDLC-1909, RFC-0073 OQ-5, DEC-0747).
 *
 * The table holds what `scripts/extension-copy-check.mjs` observed with a real `claude` command,
 * and nothing taken from documentation. A kind or case without a result is `not known`. For a new
 * Claude Code version, run the script again and copy its output here.
 */

/** The Claude Code version the table was observed with. */
export const RULES_TESTED_WITH = '2.1.358';

export type CopyKind = 'plugin' | 'agent' | 'skill' | 'command' | 'hook' | 'rule' | 'mcp';
export type CopySource = 'project' | 'user' | 'plugin';
export type CopyPair = 'project+user' | 'project+plugin' | 'user+plugin';
/**
 * `same`: two files with the same text. `link`: two places that are one file; with a plugin, a link
 * into the folder the session loads the plugin from.
 */
export type CopyForm = 'copy' | 'same' | 'link';
export type CopyResult = 'replaces' | 'loads beside it' | 'runs twice' | 'not known';
export type ExtensionMark = 'in use' | 'replaced' | 'switched off' | 'not known';

export interface CopyOutcome {
  result: CopyResult;
  /** With `replaces`: the source whose copy the session loads. */
  winner?: CopySource;
}

type Forms = Partial<Record<CopyForm, CopyOutcome>>;

const UNKNOWN: CopyOutcome = { result: 'not known' };
const BESIDE: CopyOutcome = { result: 'loads beside it' };
const TWICE: CopyOutcome = { result: 'runs twice' };
const by = (winner: CopySource): CopyOutcome => ({ result: 'replaces', winner });
const always = (outcome: CopyOutcome): Forms => ({ copy: outcome, same: outcome, link: outcome });

export const COPY_RULES: Record<CopyKind, Partial<Record<CopyPair, Forms>>> = {
  skill: {
    'project+user': { copy: by('user') },
    'project+plugin': always(BESIDE),
    // A user link into the plugin's folder is listed once, under the plain name.
    'user+plugin': { copy: BESIDE, same: BESIDE, link: by('user') },
  },
  command: {
    'project+user': { copy: by('user') },
    'project+plugin': always(BESIDE),
    'user+plugin': always(BESIDE),
  },
  agent: {
    'project+user': { copy: by('project') },
    'project+plugin': always(BESIDE),
    'user+plugin': always(BESIDE),
  },
  rule: { 'project+user': { copy: BESIDE } },
  hook: {
    'project+user': { copy: TWICE },
    'project+plugin': { copy: TWICE, same: TWICE },
    'user+plugin': { copy: TWICE, same: TWICE },
  },
  mcp: {
    'project+user': { copy: by('project') },
    'project+plugin': { copy: BESIDE, same: by('project') },
    'user+plugin': { copy: BESIDE, same: by('user') },
  },
  // Two plugins of one name were tried in one install order only.
  plugin: {},
};

/**
 * A skill and a command of one name: the one a session loads, for two in the project or user
 * folder (in any mix) and for two inside one plugin.
 */
export const SKILL_AGAINST_COMMAND = { folders: 'skill', plugin: 'command' } as const;

/**
 * What a project copy of a plugin's item does, per kind. A fresh copy has the same text as the
 * plugin's item.
 */
export function projectCopyOfPlugin(): Record<CopyKind, CopyResult> {
  return Object.fromEntries(
    Object.entries(COPY_RULES).map(([kind, pairs]) => [
      kind,
      pairs['project+plugin']?.same?.result ?? 'not known',
    ]),
  ) as Record<CopyKind, CopyResult>;
}

/** One listed item, as far as the marks need it. */
export interface Copy {
  kind: CopyKind;
  /** The name without a plugin's prefix. */
  bare: string;
  /** The name a session lists it under. */
  name: string;
  source: CopySource;
  /** The plugin it comes from. */
  plugin?: { id: string; name: string; linkTested: boolean };
  /** The real path of its file; equal for two places that are one file. */
  real: string;
  /** What two copies with the same text share; for a hook its command, for a server its start. */
  identity: string;
  /** More that must be equal for `same`; a difference here is a case without a result. */
  detail?: string;
  /** Set when the case is not one the test covered, whatever the other copies are. */
  untested?: boolean;
  mark: ExtensionMark;
}

const PAIR: Record<string, CopyPair> = {
  'project,user': 'project+user',
  'plugin,project': 'project+plugin',
  'plugin,user': 'user+plugin',
};

function formOf(a: Copy, b: Copy): CopyForm | undefined {
  // One settings or server file holds many entries, so a path says nothing for these two.
  if (a.kind !== 'hook' && a.kind !== 'mcp' && a.real === b.real) return 'link';
  if (a.identity !== b.identity) return 'copy';
  return a.detail === b.detail ? 'same' : undefined;
}

/** What two items of one kind do to each other; `undefined` when they are not copies. */
function between(a: Copy, b: Copy): CopyOutcome | undefined {
  // A hook is a copy of another only when it runs the same command for the same event.
  if (a.kind === 'hook') {
    if (a.name.replace(/^[^:[]+:/, '') !== b.name.replace(/^[^:[]+:/, '')) return undefined;
    if (a.identity !== b.identity) return undefined;
  } else if (a.bare !== b.bare) {
    // A server with another name and the same start: not tried.
    return a.kind === 'mcp' && a.identity === b.identity ? UNKNOWN : undefined;
  }
  if (a.kind === 'plugin') return UNKNOWN;
  if (a.source === 'plugin' && b.source === 'plugin') {
    // Two plugins put their names before their items; two of one plugin name were not tried.
    return a.plugin?.name === b.plugin?.name ? UNKNOWN : undefined;
  }
  if (a.source === b.source) return UNKNOWN;
  const pair = PAIR[[a.source, b.source].sort().join()] as CopyPair;
  const form = formOf(a, b);
  const plugin = a.plugin ?? b.plugin;
  if (!form || (form === 'link' && plugin && !plugin.linkTested)) return UNKNOWN;
  return COPY_RULES[a.kind][pair]?.[form] ?? UNKNOWN;
}

/** The skill and the command of one name, where a session loads only one of them. */
function skillAndCommand(item: Copy, other: Copy): 'lost' | 'unknown' | undefined {
  const kinds = [item.kind, other.kind].sort().join();
  if (kinds !== 'command,skill' || item.bare !== other.bare) return undefined;
  const plugins = [item, other].filter((c) => c.source === 'plugin').length;
  // A plugin's item carries its plugin's name, so it does not meet one of a folder.
  if (plugins === 1 || (plugins === 2 && item.plugin?.id !== other.plugin?.id)) return undefined;
  const winner = SKILL_AGAINST_COMMAND[plugins === 2 ? 'plugin' : 'folders'];
  if (other.mark === 'switched off') return 'unknown';
  return item.kind === winner ? undefined : 'lost';
}

/**
 * Set the marks. An item that is switched off keeps that mark. `listing` is the names of the newest
 * `skill_listing` of the project, and `hidden` says which skills their own settings keep out of it;
 * a skill mark the listing disagrees with becomes `not known`.
 */
export function markCopies<T extends Copy>(
  items: readonly T[],
  listing: ReadonlySet<string> | undefined,
  hidden: (item: T) => boolean,
): void {
  const off = new Set(items.filter((i) => i.mark === 'switched off'));
  const lostTo = new Map<T, T[]>();
  for (const item of items) {
    if (off.has(item)) continue;
    const winners: T[] = [];
    let unknown = item.untested === true;
    for (const other of items) {
      if (other === item) continue;
      if (skillAndCommand(item, other) === 'lost') winners.push(other);
      else if (skillAndCommand(item, other) === 'unknown') unknown = true;
      if (other.kind !== item.kind || off.has(other)) continue;
      const outcome = between(item, other);
      if (outcome?.result === 'not known') unknown = true;
      else if (outcome?.result === 'replaces' && outcome.winner !== item.source) {
        // An untested copy, such as a server nobody has approved, may not be loaded at all.
        if (other.untested) unknown = true;
        else winners.push(other);
      }
    }
    item.mark = winners.length > 0 ? 'replaced' : unknown ? 'not known' : 'in use';
    if (winners.length > 0) lostTo.set(item, winners);
  }
  if (!listing) return;

  const doubted = new Set<T>();
  for (const item of items) {
    if (item.kind !== 'skill') continue;
    const listed = listing.has(item.name);
    // A replaced project or user skill shares its name with its winner, so only a plugin's shows.
    const differs =
      (item.mark === 'in use' && !listed && !hidden(item)) ||
      (item.mark === 'replaced' && item.source === 'plugin' && listed);
    if (!differs) continue;
    doubted.add(item);
    for (const winner of lostTo.get(item) ?? []) doubted.add(winner);
  }
  for (const [loser, winners] of lostTo) {
    if (winners.some((w) => doubted.has(w))) doubted.add(loser);
  }
  for (const item of doubted) item.mark = 'not known';
}
