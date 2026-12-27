/**
 * Ingest explanatory markdown sections as knowledge entries (RFC-0053 OQ-4,
 * AISDLC-782). Explanation, history and rationale leave the always-loaded prefix
 * and arrive just-in-time; each `##` section becomes one entry carrying trunk,
 * source (file#anchor) and decay.
 */
import { dump } from '../util/yaml.js';
import { hashValue, parseEntryFile, validateEntryFields } from './entry.js';
import {
  countIngestWrite,
  emptyIngestCounts,
  ingestEntry,
  refuseSharedId,
  sourceOwner,
  type IngestWriteCounts,
} from './ingest-write.js';
import type { KnowledgeStore } from './knowledge-store.js';
import type { Ontology } from './ontology.js';

export interface IngestOptions {
  /** Repo-relative path of the markdown file; becomes the entry source. */
  source: string;
  observed: string;
  trunk?: string;
  decay?: string;
  /** Only ingest sections whose heading is listed; default is every `##` section. */
  headings?: string[];
}

export interface IngestedEntry {
  /** Path under the tracked knowledge root: `<trunk>/<id>.md`, shortened when too long. */
  path: string;
  text: string;
  /** Frontmatter fields and the body after the closing `---`, as written through the store. */
  fields: Record<string, unknown>;
  body: string;
}

export function slugify(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Longest id used whole as a file name; file systems stop at 255 bytes. */
const MAX_NAME = 200;

function fileName(id: string): string {
  if (id.length <= MAX_NAME) return `${id}.md`;
  return `${id.slice(0, MAX_NAME - 13)}-${hashValue(id).slice(0, 12)}.md`;
}

/** Split markdown into `##` sections (heading text and body). */
export function splitSections(markdown: string): { heading: string; body: string }[] {
  const out: { heading: string; body: string }[] = [];
  let cur: { heading: string; lines: string[] } | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^## (.+?)\s*$/.exec(line);
    if (m) {
      if (cur) out.push({ heading: cur.heading, body: cur.lines.join('\n').trim() });
      cur = { heading: m[1], lines: [] };
    } else if (cur) {
      cur.lines.push(line);
    }
  }
  if (cur) out.push({ heading: cur.heading, body: cur.lines.join('\n').trim() });
  return out;
}

export function sectionsToEntries(
  markdown: string,
  ontology: Ontology,
  opts: IngestOptions,
): IngestedEntry[] {
  const trunk = opts.trunk ?? 'process';
  const decay = opts.decay ?? 'durable';
  const entries: IngestedEntry[] = [];
  const used = new Set<string>();
  for (const s of splitSections(markdown)) {
    if (!s.body) continue;
    // Repeated headings are numbered in reading order, before the heading filter, so a
    // section keeps its name whatever is selected.
    const base = slugify(s.heading);
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    if (opts.headings && !opts.headings.includes(s.heading)) continue;
    const value = s.body
      .split(/\n\s*\n/)[0]
      .replace(/\s+/g, ' ')
      .trim();
    const fields = {
      id: `section-${slugify(opts.source)}-${slug}`,
      trunk,
      type: 'fact',
      value,
      confidence: 0.7,
      authority: 'inferred',
      scope: 'internal',
      source: `${opts.source}#${slug}`,
      observed: opts.observed,
      decay,
      relations: [],
      contentHash: hashValue(value),
    };
    const errors = validateEntryFields(fields, ontology);
    if (errors.length > 0) throw new Error(`section '${s.heading}': ${errors.join('; ')}`);
    const body = `\n${s.body}\n`;
    const text = `---\n${dump(fields)}---\n${body}`;
    // Round-trip guard: what we write must parse back as an entry.
    if (!('fields' in parseEntryFile(text))) throw new Error(`section '${s.heading}': unparseable`);
    entries.push({ path: `${trunk}/${fileName(fields.id)}`, text, fields, body });
  }
  return entries;
}

/** The markdown file of a section entry source (`file#anchor`). */
function sourceFile(source: string): string {
  const hash = source.lastIndexOf('#');
  return hash < 0 ? source : source.slice(0, hash);
}

/**
 * Write section entries to the tracked root. An entry is never overwritten from another file
 * that still exists, nor twice by two files in one run (AISDLC-1797).
 */
export async function ingestSectionEntries(
  store: KnowledgeStore,
  entries: IngestedEntry[],
  o: { projectDir: string; principal: string; report: (line: string) => void },
): Promise<IngestWriteCounts & { unchanged: number }> {
  const counts = { ...emptyIngestCounts(), unchanged: 0 };
  // Found by id, so an entry stored under an earlier path is re-ingested where it is.
  const stored = new Map(store.list('tracked').map((s) => [s.fields.id, s]));
  const written = new Map<string, string>();
  for (const e of entries) {
    const id = String(e.fields.id);
    const file = sourceFile(String(e.fields.source));
    const prior = stored.get(id);
    const first = written.get(id);
    const priorFile = first ?? (prior ? sourceFile(String(prior.fields.source ?? '')) : '');
    const owner = priorFile ? sourceOwner(o.projectDir, priorFile, file) : 'same';
    if (owner === 'other') {
      refuseSharedId(counts, id, file, priorFile, o.report);
      continue;
    }
    written.set(id, file);
    // A moved file is rewritten even when its text is unchanged, so the source follows it.
    if (
      owner === 'same' &&
      prior?.fields.contentHash === e.fields.contentHash &&
      prior?.body === e.body
    ) {
      counts.unchanged++;
      continue;
    }
    const r = await ingestEntry(
      store,
      { fields: e.fields, body: e.body },
      { scope: 'tracked', path: e.path, principal: o.principal, exists: prior !== undefined },
    );
    countIngestWrite(counts, r, o.report);
  }
  return counts;
}
