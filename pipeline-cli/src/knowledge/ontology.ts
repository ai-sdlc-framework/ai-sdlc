/**
 * Knowledge ontology (RFC-0053 OQ-1 / OQ-3): the trunks, entry types, allowed
 * relations and the closed proof-kind vocabulary used later for promotion.
 * The file lives at `<trackedRoot>/ontology.yaml`; when absent the built-in
 * default applies.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as yaml from '../util/yaml.js';
import { dump } from '../util/yaml.js';
import { parseSettings, type ProposalSettings } from './proposals.js';

/** What a vocabulary term can carry beyond its name (AISDLC-1539.2). All optional. */
export interface VocabTerm {
  definition?: string;
  example?: string;
  /** The store vocabulary version at which the term was added. */
  version?: number;
  aliases?: string[];
}

/** The three vocabularies a store can add to at run time. */
export type VocabKind = 'trunks' | 'entryTypes' | 'relations';
export const VOCAB_KINDS: readonly VocabKind[] = ['trunks', 'entryTypes', 'relations'];

export interface Ontology {
  trunks: string[];
  entryTypes: string[];
  relations: string[];
  proofKinds: string[];
  /**
   * Metadata per term name, for the terms that have any. A plain name list (the default and
   * today's files) has none: no definition, example or aliases yet.
   */
  terms?: Partial<Record<VocabKind, Record<string, VocabTerm>>>;
  /** Aliases of the store itself. */
  aliases?: string[];
  /** Vocabulary version: the number of additions and aliases recorded; absent means 0. */
  version?: number;
  /** Proposal scoring weights and bands for this store (AISDLC-1539.3). */
  proposals?: ProposalSettings;
}

export const ONTOLOGY_FILE = 'ontology.yaml';

export const DEFAULT_ONTOLOGY: Ontology = {
  trunks: ['systems', 'products', 'customers', 'decisions', 'people', 'process', 'memory'],
  entryTypes: ['fact', 'decision', 'constraint', 'procedure', 'person', 'system'],
  relations: ['supports', 'contradicts', 'supersedes', 'depends_on'],
  proofKinds: ['test-id', 'decision-id', 'path-exists', 'allowlisted-command'],
};

const LIST_KEYS = ['trunks', 'entryTypes', 'relations', 'proofKinds'] as const;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const isStr = (x: unknown): x is string => typeof x === 'string' && x !== '';
const isStrList = (x: unknown): x is string[] => Array.isArray(x) && x.every(isStr);

/** Parse and validate ontology YAML text; returns the ontology and any errors. */
export function parseOntology(text: string): { ontology: Ontology; errors: string[] } {
  const errors: string[] = [];
  const ontology: Ontology = { trunks: [], entryTypes: [], relations: [], proofKinds: [] };
  let doc: unknown;
  try {
    doc = yaml.load(text, { schema: yaml.JSON_SCHEMA });
  } catch (err) {
    return { ontology, errors: [`ontology: invalid YAML: ${(err as Error).message}`] };
  }
  const obj = (doc ?? {}) as Record<string, unknown>;
  for (const key of LIST_KEYS) {
    const v = obj[key];
    if (!Array.isArray(v) || v.length === 0) {
      errors.push(`ontology: '${key}' must be a non-empty list of strings`);
      continue;
    }
    const names: string[] = [];
    let ok = true;
    for (const item of v) {
      if (isStr(item)) {
        names.push(item);
        continue;
      }
      const o = item as Record<string, unknown> | null;
      const termOk =
        key !== 'proofKinds' &&
        o !== null &&
        typeof o === 'object' &&
        isStr(o.name) &&
        (o.definition === undefined || isStr(o.definition)) &&
        (o.example === undefined || isStr(o.example)) &&
        (o.version === undefined || Number.isInteger(o.version)) &&
        (o.aliases === undefined || isStrList(o.aliases));
      if (!termOk) {
        ok = false;
        break;
      }
      const name = o.name as string;
      names.push(name);
      const term: VocabTerm = {};
      if (o.definition !== undefined) term.definition = o.definition as string;
      if (o.example !== undefined) term.example = o.example as string;
      if (o.version !== undefined) term.version = o.version as number;
      if (o.aliases !== undefined) term.aliases = o.aliases as string[];
      const kind = key as VocabKind;
      ((ontology.terms ??= {})[kind] ??= {})[name] = term;
    }
    if (!ok) {
      errors.push(
        key === 'proofKinds'
          ? `ontology: '${key}' must be a non-empty list of strings`
          : `ontology: '${key}' must be a non-empty list of names or {name, definition, example, version, aliases} entries`,
      );
    } else {
      ontology[key] = names;
    }
  }
  if (obj.aliases !== undefined) {
    if (isStrList(obj.aliases)) ontology.aliases = obj.aliases;
    else errors.push("ontology: 'aliases' must be a list of strings");
  }
  if (obj.version !== undefined) {
    if (Number.isInteger(obj.version) && (obj.version as number) >= 0) {
      ontology.version = obj.version as number;
    } else errors.push("ontology: 'version' must be a non-negative integer");
  }
  if (obj.proposals !== undefined) {
    const r = parseSettings(obj.proposals);
    ontology.proposals = r.settings;
    errors.push(...r.errors);
  }
  return { ontology, errors };
}

export function loadOntology(trackedRootAbs: string): { ontology: Ontology; errors: string[] } {
  const file = join(trackedRootAbs, ONTOLOGY_FILE);
  if (!existsSync(file)) return { ontology: DEFAULT_ONTOLOGY, errors: [] };
  return parseOntology(readFileSync(file, 'utf-8'));
}

/** The YAML document for an ontology: plain names where a term has no metadata. */
export function serializeOntology(o: Ontology): string {
  const doc: Record<string, unknown> = {};
  if (o.version !== undefined) doc.version = o.version;
  if (o.aliases && o.aliases.length > 0) doc.aliases = o.aliases;
  if (o.proposals) doc.proposals = o.proposals;
  for (const key of LIST_KEYS) {
    doc[key] = o[key].map((name) => {
      const term = key === 'proofKinds' ? undefined : o.terms?.[key]?.[name];
      return term && Object.keys(term).length > 0 ? { name, ...term } : name;
    });
  }
  return dump(doc);
}

/** Write the ontology to `<trackedRoot>/ontology.yaml`, creating the directory when needed. */
export function writeOntology(trackedRootAbs: string, o: Ontology): void {
  const file = join(trackedRootAbs, ONTOLOGY_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, serializeOntology(o));
}

export type VocabTarget = { kind: 'store' } | { kind: VocabKind; name: string };

export interface VocabChange {
  ontology: Ontology;
  /** The new vocabulary version. */
  version: number;
}

function requireText(label: string, v: string | undefined): string {
  if (!v || v.trim() === '') throw new Error(`a ${label} is required`);
  return v.trim();
}

/** Every name and alias in a vocabulary kind, lower-cased, for collision checks. */
function takenNames(o: Ontology, kind: VocabKind): Set<string> {
  const out = new Set(o[kind].map((n) => n.toLowerCase()));
  for (const t of Object.values(o.terms?.[kind] ?? {})) {
    for (const a of t.aliases ?? []) out.add(a.toLowerCase());
  }
  return out;
}

/**
 * The ontology with one trunk, entry type or relation type added. Throws, changing nothing,
 * when the name is malformed or taken or when the definition or example is missing.
 */
export function withTerm(
  o: Ontology,
  kind: VocabKind,
  term: { name: string; definition?: string; example?: string },
): VocabChange {
  const name = (term.name ?? '').trim();
  if (!NAME_RE.test(name)) {
    throw new Error(`'${name}' is not a valid name (letters, digits, '-' and '_')`);
  }
  const definition = requireText('definition', term.definition);
  const example = requireText('example', term.example);
  if (takenNames(o, kind).has(name.toLowerCase())) {
    throw new Error(`'${name}' already exists (as a name or alias) in ${kind}`);
  }
  const version = (o.version ?? 0) + 1;
  const next: Ontology = {
    ...o,
    [kind]: [...o[kind], name],
    terms: { ...o.terms, [kind]: { ...o.terms?.[kind], [name]: { definition, example, version } } },
    version,
  };
  return { ontology: next, version };
}

/** The ontology with one alias added to the store or to an existing term. */
export function withAlias(o: Ontology, target: VocabTarget, aliasText: string): VocabChange {
  const alias = requireText('alias', aliasText);
  const version = (o.version ?? 0) + 1;
  if (target.kind === 'store') {
    if ((o.aliases ?? []).some((a) => a.toLowerCase() === alias.toLowerCase())) {
      throw new Error(`alias '${alias}' already set on the store`);
    }
    return { ontology: { ...o, aliases: [...(o.aliases ?? []), alias], version }, version };
  }
  const { kind, name } = target;
  if (!o[kind].includes(name)) throw new Error(`unknown ${kind} '${name}'`);
  if (takenNames(o, kind).has(alias.toLowerCase())) {
    throw new Error(`alias '${alias}' already names or aliases a term in ${kind}`);
  }
  const cur = o.terms?.[kind]?.[name] ?? {};
  const term: VocabTerm = { ...cur, aliases: [...(cur.aliases ?? []), alias] };
  return {
    ontology: {
      ...o,
      terms: { ...o.terms, [kind]: { ...o.terms?.[kind], [name]: term } },
      version,
    },
    version,
  };
}

/**
 * The ontology with a term renamed (AISDLC-1539.4): the new name takes the term's metadata and
 * aliases, and the old name becomes an alias of it. Throws, changing nothing, when `from` is
 * unknown or `to` is malformed or taken.
 */
export function withRename(o: Ontology, kind: VocabKind, from: string, to: string): VocabChange {
  const name = (to ?? '').trim();
  if (!o[kind].includes(from)) throw new Error(`unknown ${kind} '${from}'`);
  if (!NAME_RE.test(name)) {
    throw new Error(`'${name}' is not a valid name (letters, digits, '-' and '_')`);
  }
  if (takenNames(o, kind).has(name.toLowerCase())) {
    throw new Error(`'${name}' already exists (as a name or alias) in ${kind}`);
  }
  const version = (o.version ?? 0) + 1;
  const { [from]: cur, ...rest } = o.terms?.[kind] ?? {};
  const term: VocabTerm = { ...cur, aliases: [...(cur?.aliases ?? []), from] };
  return {
    ontology: {
      ...o,
      [kind]: o[kind].map((n) => (n === from ? name : n)),
      terms: { ...o.terms, [kind]: { ...rest, [name]: term } },
      version,
    },
    version,
  };
}

/**
 * The ontology with `from` merged into `into`: `from` leaves the list and it and its aliases
 * become aliases of `into`. Throws, changing nothing, when either is unknown or they are one.
 */
export function withMerge(o: Ontology, kind: VocabKind, from: string, into: string): VocabChange {
  if (!o[kind].includes(from)) throw new Error(`unknown ${kind} '${from}'`);
  if (!o[kind].includes(into)) throw new Error(`unknown ${kind} '${into}'`);
  if (from === into) throw new Error('cannot merge a term into itself');
  const version = (o.version ?? 0) + 1;
  const { [from]: gone, ...rest } = o.terms?.[kind] ?? {};
  const target = rest[into] ?? {};
  const aliases = [...new Set([...(target.aliases ?? []), from, ...(gone?.aliases ?? [])])];
  return {
    ontology: {
      ...o,
      [kind]: o[kind].filter((n) => n !== from),
      terms: { ...o.terms, [kind]: { ...rest, [into]: { ...target, aliases } } },
      version,
    },
    version,
  };
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function hasPhrase(text: string, phrase: string): boolean {
  return new RegExp(`(^|[^\\w])${escapeRe(phrase)}($|[^\\w])`, 'i').test(text);
}

/**
 * Query text widened by the aliases it contains (AISDLC-1539.2): an alias of a trunk or entry
 * type adds that trunk or type name, which the index holds for every entry; an alias of the
 * store adds every trunk name, so the store's entries match. Relation aliases add the relation
 * name. Text with no alias in it is returned unchanged.
 */
export function expandQuery(text: string, o: Ontology): string {
  const extra: string[] = [];
  for (const kind of VOCAB_KINDS) {
    for (const [name, term] of Object.entries(o.terms?.[kind] ?? {})) {
      if ((term.aliases ?? []).some((a) => hasPhrase(text, a))) extra.push(name);
    }
  }
  if ((o.aliases ?? []).some((a) => hasPhrase(text, a))) extra.push(...o.trunks);
  return extra.length === 0 ? text : `${text} ${[...new Set(extra)].join(' ')}`;
}
