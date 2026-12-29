/**
 * `cli-context` — RFC-0053 knowledge layer tooling.
 *
 * Subcommands:
 *   ingest-sections — write each `##` section of a markdown file as a knowledge entry
 *                     (trunk, source, decay) under the tracked root (AISDLC-782).
 *   validate        — validate entries in both knowledge roots and the ontology.
 *                     Exit 1 on any error; `--strict` also fails on classification
 *                     warnings (likely mis-scoped entries).
 *   ingest-memory / mark-recalled — auto-memory trunk ingest and harness-recall ledger marks (AISDLC-783).
 *   promote <id> --proof <kind:value> [--to canonical --by human] — verifier promotion (AISDLC-776).
 *   confirm / correct / supersede / coverage — human surface (AISDLC-786).
 *   audit / refute / reobserve — knowledge log listing, refutation, 30 percent re-observation.
 *   check-pr-body   — fail when a PR body (`--body-file <path>` or stdin) cites a
 *                     protected entry id or the protected root path.
 *   index           — rebuild the retrieval index from the entries on disk.
 *   query <text>    — ranked entry ids, contentHash and citations within `--budget`/`--min-score`;
 *                     `--session <id>` omits entries already loaded in that session.
 *   related <id>    — entries reachable over relation edges, with relation type and depth
 *                     (`--depth`, `--type`, `--direction out|in|both`, `--json`) (AISDLC-1539.8).
 *   graph [id]      — the relation subgraph as `--format mermaid|dot|json`, by `<id> --depth`,
 *                     `--trunk` or `--type`. related and graph refuse on a non-files backend.
 *   session-reset / session-compact — clear / PreCompact handling of the session load ledger (AISDLC-780).
 *   eval            — score the golden set (recall at 5, MRR, nDCG); `--gate` applies the ranking
 *                     gate; `--set synthetic` reports without gating (AISDLC-778).
 *   mine / synthesize / citation-rate — evaluator-only quarantine feeds and the report-only
 *                     citation rate (AISDLC-778).
 *   check-scope     — fail when a protected entry is in the configured tracked root, or the
 *                     configured protected root is tracked / not git-ignored. With `--rev`, also
 *                     scans every commit in the pushed range, not only HEAD/the index. Paths a
 *                     backend declares in `localPaths()` get the protected-root rules (AISDLC-1433).
 *   check-backend   — report whether the configured backend module resolves, its factory opens,
 *                     and each declared local path is git-ignored (`--format json` for doctor).
 *   sync / status   — run the backend's optional `sync()` then rebuild the index, recording the
 *                     outcome in a stamp file; print `status()` merged with that stamp. One JSON
 *                     line each; `supported: false` on a backend without them (AISDLC-1459).
 *   create / list / get — create one entry from JSON on stdin, list entries with filters, read one
 *                     entry, all through the configured KnowledgeStore (AISDLC-1470).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import process from 'node:process';
import yargs, { type Argv } from 'yargs';
import { hideBin } from 'yargs/helpers';
import { now } from '../clock.js';
import { DEFAULT_KNOWLEDGE_BACKEND, loadKnowledgeConfig } from '../knowledge/config.js';
import { hashValue, type KnowledgeEntry, validateEntryFields } from '../knowledge/entry.js';
import {
  backendSelection,
  KnowledgeBackendError,
  type ListScope,
  openKnowledgeStore,
  type StoredEntry,
  storeOntology,
  toEntries,
  type WriteResult,
} from '../knowledge/knowledge-store.js';
import type { IngestWriteCounts } from '../knowledge/ingest-write.js';
import { captureFactForProject, exportableEntries } from '../knowledge/data-room.js';
import {
  checkKnowledgeBackend,
  checkKnowledgeScope,
  checkKnowledgeScopeRange,
} from '../knowledge/scope-check.js';
import { INGEST_SOURCES, ingestSource, type IngestSource } from '../knowledge/ingest-sources.js';
import { layerRecord, type LayerRecord } from '../knowledge/layers.js';
import { STORE_LAYER } from '../knowledge/homes.js';
import { ingestMemoryForProject } from '../knowledge/ingest-memory.js';
import { resolveMemoryDir } from '../memory-dream/resolve-dir.js';
import { ingestSectionEntries, sectionsToEntries } from '../knowledge/ingest-sections.js';
import { VOCAB_KINDS, type VocabKind, type VocabTarget } from '../knowledge/ontology.js';
import { auditLines, readKnowledgeLog } from '../knowledge/log.js';
import { citationRate, renderCitationRate, sessionIds } from '../knowledge/eval/citation.js';
import {
  BASELINE_PATH,
  evaluateGate,
  loadEvaluationConfig,
  readBaseline,
  writeBaseline,
} from '../knowledge/eval/gate.js';
import { type EvalQuestion, loadGolden, liveEntryIds, runEval } from '../knowledge/eval/golden.js';
import {
  generateSynthetic,
  mineQuestions,
  readSynthetic,
  writeSynthetic,
} from '../knowledge/eval/quarantine.js';
import {
  buildDashboard,
  confirmEntry,
  correctEntry,
  renderDashboard,
  supersedeEntry,
} from '../knowledge/human.js';
import {
  type Actor,
  promoteEntry,
  reobserveEntry,
  refuteEntry,
  type Role,
} from '../knowledge/promote.js';
import { resolveKnowledgePrincipal, systemPrincipalDeps } from '../knowledge/principal.js';
import {
  compactSession,
  queryIndex,
  buildGraph,
  relatedEntries,
  renderGraph,
  rebuildIndex,
  recordHarnessRecall,
  resetSession,
} from '../knowledge/retrieval/service.js';
import {
  indexState,
  recordRebuildOutcome,
  refreshIndexIfBehind,
} from '../knowledge/retrieval/freshness.js';
import { findProtectedCitations, validateKnowledge } from '../knowledge/store.js';
import type { ProposalKind } from '../knowledge/proposals.js';
import { buildVocabReport, renderVocabReport } from '../knowledge/vocab-report.js';
import { knowledgeSyncStatus, runKnowledgeSync } from '../knowledge/sync.js';
import { dump } from '../util/yaml.js';

const VOCAB_ROUTES: Record<string, VocabKind> = {
  'add-type': 'entryTypes',
  'add-relation': 'relations',
  'add-trunk': 'trunks',
};

const RENAME_KINDS: Record<string, VocabKind> = {
  type: 'entryTypes',
  relation: 'relations',
  trunk: 'trunks',
};

/** `cli-context vocab ...`: run-time vocabulary routes for the store of `--project-dir`. */
async function runVocab(
  projectDir: string,
  route: string,
  a: {
    name?: string;
    definition?: string;
    example?: string;
    alias?: string;
    on?: string;
    kind?: string;
    to?: string;
  },
): Promise<void> {
  const { store, trackedAbs } = knowledgeCtx(projectDir);
  const out = (o: Record<string, unknown>): boolean =>
    process.stdout.write(`${JSON.stringify(o)}\n`);
  if (route === 'list') {
    const { ontology, errors } = storeOntology(store, trackedAbs);
    out({ ok: errors.length === 0, errors, ontology });
    if (errors.length > 0) process.exitCode = 1;
    return;
  }
  const supported =
    route === 'alias'
      ? store.addVocabAlias
      : route === 'rename'
        ? store.renameVocabTerm
        : route === 'merge'
          ? store.mergeVocabTerm
          : store.addVocabTerm;
  if (!supported) {
    out({
      ok: false,
      supported: false,
      error: `backend '${store.kind}' does not support vocab ${route}`,
    });
    process.exitCode = 1;
    return;
  }
  try {
    const { principal } = resolveActor(projectDir);
    let r: { version: number; repointed?: string[] };
    if (route === 'rename' || route === 'merge') {
      const kind = RENAME_KINDS[String(a.kind ?? 'type')];
      if (!kind) throw new Error(`--kind must be one of ${Object.keys(RENAME_KINDS).join(', ')}`);
      const fn = route === 'rename' ? store.renameVocabTerm! : store.mergeVocabTerm!;
      r = await fn.call(store, kind, String(a.name), String(a.to), principal);
    } else if (route === 'alias') {
      let target: VocabTarget = { kind: 'store' };
      if (a.on !== undefined && a.on !== 'store') {
        const [kind, name] = a.on.split(':');
        const k = VOCAB_KINDS.find((v) => v === kind);
        if (!k || !name)
          throw new Error("--on must be 'store' or <trunks|entryTypes|relations>:<name>");
        target = { kind: k, name };
      }
      r = await store.addVocabAlias!(target, String(a.alias), principal);
    } else {
      r = await store.addVocabTerm!(
        VOCAB_ROUTES[route],
        { name: String(a.name), definition: a.definition, example: a.example },
        principal,
      );
    }
    out({ ok: true, supported: true, ...r });
  } catch (err) {
    out({ ok: false, supported: true, error: (err as Error).message });
    process.exitCode = 1;
  }
}

const PROPOSAL_KINDS: Record<string, ProposalKind> = {
  type: 'entryTypes',
  relation: 'relations',
  trunk: 'trunks',
  'proof-kind': 'proofKinds',
};

/** `cli-context vocab propose|proposals|accept|reject|rescore` (AISDLC-1539.3). */
async function runProposal(
  projectDir: string,
  route: 'propose' | 'proposals' | 'accept' | 'reject' | 'rescore',
  a: {
    name?: string;
    kind?: string;
    definition?: string;
    example?: string;
    entries?: string[];
    score?: number;
    id?: string;
  },
): Promise<void> {
  const { store } = knowledgeCtx(projectDir);
  const out = (o: Record<string, unknown>): boolean =>
    process.stdout.write(`${JSON.stringify(o)}\n`);
  const fail = (error: string, supported = true): void => {
    out({ ok: false, supported, error });
    process.exitCode = 1;
  };
  if (!store.propose || !store.proposals || !store.decideProposal || !store.rescore) {
    return fail(`backend '${store.kind}' does not support vocab ${route}`, false);
  }
  try {
    if (route === 'proposals') {
      return void out({ ok: true, supported: true, proposals: store.proposals() });
    }
    if (route === 'rescore') {
      const r = store.rescore(String(a.id));
      return void out({ ok: true, supported: true, ...r, matches: r.recorded === r.recomputed });
    }
    const { principal } = resolveActor(projectDir);
    if (route === 'propose') {
      const kind = PROPOSAL_KINDS[String(a.kind ?? 'type')];
      if (!kind) return fail(`--kind must be one of ${Object.keys(PROPOSAL_KINDS).join(', ')}`);
      const r = await store.propose(
        {
          kind,
          name: String(a.name),
          definition: a.definition,
          example: a.example,
          waiting: a.entries,
          proposerScore: a.score,
        },
        principal,
      );
      out({ ok: r.outcome !== 'refused', supported: true, ...r });
      if (r.outcome === 'refused') process.exitCode = 1;
      return;
    }
    const r = await store.decideProposal(String(a.id), route, principal);
    out({ ok: true, supported: true, ...r });
  } catch (err) {
    fail((err as Error).message);
  }
}

interface UnknownTerm {
  kind: 'type' | 'relation' | 'trunk';
  name: string;
}

/** The entry's type, trunk and relation names the vocabulary does not have (AISDLC-1539.5). */
export function unknownTerms(
  fields: Record<string, unknown>,
  ontology: {
    entryTypes: readonly string[];
    trunks: readonly string[];
    relations: readonly string[];
  },
): UnknownTerm[] {
  const out: UnknownTerm[] = [];
  const add = (kind: UnknownTerm['kind'], name: unknown, known: readonly string[]): void => {
    if (typeof name !== 'string' || name === '' || known.includes(name)) return;
    if (!out.some((t) => t.kind === kind && t.name === name)) out.push({ kind, name });
  };
  add('type', fields.type, ontology.entryTypes);
  add('trunk', fields.trunk, ontology.trunks);
  if (Array.isArray(fields.relations)) {
    for (const r of fields.relations as { type?: unknown }[]) {
      add('relation', r?.type, ontology.relations);
    }
  }
  return out;
}

/**
 * Send each unknown term through the 1539.3 proposal route and print its band and outcome.
 * Returns the reason the entry is not written (a term was pending, dropped or refused), or
 * undefined when every term was created.
 */
export async function proposeUnknownTerms(
  store: ReturnType<typeof knowledgeCtx>['store'],
  terms: UnknownTerm[],
  a: { definition?: string; example?: string; entry: string },
  principal: string,
): Promise<string | undefined> {
  if (!store.propose) return `backend '${store.kind}' does not support proposals`;
  let stop: string | undefined;
  for (const t of terms) {
    const r = await store.propose(
      {
        kind: PROPOSAL_KINDS[t.kind]!,
        name: t.name,
        definition: a.definition,
        example: a.example,
        waiting: a.entry ? [a.entry] : [],
      },
      principal,
    );
    process.stdout.write(`${JSON.stringify({ proposed: t.kind, ...r })}\n`);
    if (r.outcome !== 'created' && !stop) {
      stop = `${t.kind} '${t.name}' proposal ${r.outcome}${r.band ? ` (band ${r.band})` : ''}${
        r.reason ? `: ${r.reason}` : ''
      }; entry not written`;
    }
  }
  return stop;
}

function knowledgeCtx(projectDir: string) {
  const config = loadKnowledgeConfig(projectDir);
  const abs = (p: string): string => (isAbsolute(p) ? p : join(projectDir, p));
  const trackedAbs = abs(config.trackedRoot);
  const store = openKnowledgeStore(
    {
      ...backendSelection(config),
      trackedRoot: trackedAbs,
      protectedRoot: abs(config.protectedRoot),
    },
    projectDir,
  );
  return {
    trackedAbs,
    store,
    verify: { projectDir, config, ontology: storeOntology(store, trackedAbs).ontology },
  };
}

/** A stored entry as printed by `list --json` and `get --json`. */
function entryJson(e: StoredEntry): Record<string, unknown> {
  return {
    id: e.fields.id,
    scope: e.scope,
    path: e.path,
    ...(e.version === undefined ? {} : { version: e.version }),
    fields: e.fields,
    body: e.body,
  };
}

/** A record of another layer in the shape `get --json` prints a stored entry. */
function layerJson(r: LayerRecord): Record<string, unknown> {
  const { body: _empty, superseded, ...fields } = r.entry;
  return {
    id: r.entry.id,
    layer: r.layer,
    scope: 'tracked',
    path: r.citation,
    fields: { ...fields, ...(superseded ? { status: 'superseded' } : {}) },
    body: r.text,
    excerpt: r.excerpt,
    citation: r.citation,
    supersededBy: r.supersededBy,
  };
}

/** Filters `cli-context list` applies over `store.list()` (the store has no query method). */
export interface ListFilters {
  trunk?: string;
  type?: string;
  status?: string;
  authority?: string;
}

/** Entries matching every given filter; an entry without `status` counts as `active`. */
export function filterEntries(entries: StoredEntry[], f: ListFilters): StoredEntry[] {
  const is = (want: string | undefined, got: unknown): boolean =>
    want === undefined || String(got) === want;
  return entries.filter(
    (e) =>
      is(f.trunk, e.fields.trunk) &&
      is(f.type, e.fields.type) &&
      is(f.status, e.fields.status ?? 'active') &&
      is(f.authority, e.fields.authority),
  );
}

/** Filters `cli-context export` applies after the protected partition is excluded. */
export function filterExportable(
  entries: KnowledgeEntry[],
  f: { trunk?: string; type?: string; query?: string },
): KnowledgeEntry[] {
  const q = f.query?.toLowerCase();
  return entries.filter(
    (e) =>
      (f.trunk === undefined || e.trunk === f.trunk) &&
      (f.type === undefined || e.type === f.type) &&
      (q === undefined || [e.id, e.value, e.body].some((t) => t.toLowerCase().includes(q))),
  );
}

/** Readable markdown for exported entries: id, type, trunk, authority, confidence, body. */
export function entriesToMarkdown(entries: KnowledgeEntry[]): string {
  return entries
    .map(
      (e) =>
        `## ${e.id}\n\n- type: ${e.type}\n- trunk: ${e.trunk}\n- authority: ${e.authority}\n- confidence: ${e.confidence}\n\n${e.value}\n\n${e.body.trim()}\n`,
    )
    .join('\n');
}

/**
 * Parse the `cli-context create` input: `{ "fields": {...}, "body"?: "..." }`. Throws on
 * malformed JSON or a wrong shape.
 */
export function parseCreateInput(text: string): { fields: Record<string, unknown>; body: string } {
  const raw = JSON.parse(text) as unknown;
  const obj = raw as { fields?: unknown; body?: unknown } | null;
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('input must be a JSON object { "fields": {...}, "body"?: "..." }');
  }
  if (!obj.fields || typeof obj.fields !== 'object' || Array.isArray(obj.fields)) {
    throw new Error("input must carry a 'fields' object");
  }
  if (obj.body !== undefined && typeof obj.body !== 'string') {
    throw new Error("'body' must be a string");
  }
  return { fields: { ...(obj.fields as Record<string, unknown>) }, body: obj.body ?? '' };
}

/**
 * Role is derived from a signal an agent cannot set: a human is an interactive
 * terminal on both stdin and stdout with no active-task env. Agent sessions run
 * with piped stdio and AI_SDLC_ACTIVE_TASK_ID, so they always resolve to 'agent'.
 */
export function resolveRole(
  env: NodeJS.ProcessEnv = process.env,
  tty: boolean = process.stdin.isTTY === true && process.stdout.isTTY === true,
): Role {
  return tty && !env.AI_SDLC_ACTIVE_TASK_ID ? 'human' : 'agent';
}

/** The role and audit principal for knowledge-log events written by this process. */
export function resolveActor(projectDir: string, env: NodeJS.ProcessEnv = process.env): Actor {
  const by = resolveRole(env);
  return {
    by,
    principal: resolveKnowledgePrincipal(env, systemPrincipalDeps(by, projectDir, env)),
  };
}

/**
 * Print a store write result (AISDLC-1456): `applied: <what>`, `proposed: queued as a
 * proposal`, or `rejected: <reason>` / `conflict: <reason>` (AISDLC-1457) on stderr with exit
 * code 1. A proposal is never reported as done.
 */
export function reportWrite(
  r: { status: WriteResult['status']; reason?: string },
  applied: string,
): void {
  if (r.status === 'applied') {
    process.stdout.write(`applied: ${applied}\n`);
  } else if (r.status === 'proposed') {
    process.stdout.write(`proposed: queued as a proposal${r.reason ? ` (${r.reason})` : ''}\n`);
  } else if (r.status === 'conflict') {
    process.stderr.write(`conflict: ${r.reason ?? 'the entry changed concurrently'}\n`);
    process.exitCode = 1;
  } else {
    process.stderr.write(`rejected: ${r.reason ?? 'no reason given'}\n`);
    process.exitCode = 1;
  }
}

/** One line for an ingest run; rejected writes make the command exit 1. */
function reportIngest<T extends IngestWriteCounts>(r: T, keys: (keyof T & string)[]): void {
  const parts = keys.map((k) => `${String(r[k])} ${k}`);
  if (r.proposed > 0) parts.push(`${r.proposed} queued as a proposal`);
  if (r.rejected > 0) parts.push(`${r.rejected} rejected`);
  process.stdout.write(`${parts.join(', ')}\n`);
  if (r.rejected > 0) process.exitCode = 1;
}

/** `target` itself when a file; else every `*.md` under it, recursively, sorted (project-relative). */
function markdownFilesUnder(projectDir: string, target: string): string[] {
  if (!statSync(join(projectDir, target)).isDirectory()) return [target];
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const e of readdirSync(join(projectDir, rel), { withFileTypes: true })) {
      const next = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(next);
      else if (e.name.endsWith('.md')) out.push(next);
    }
  };
  walk(target.replace(/\/+$/, ''));
  return out.sort();
}

export function buildContextCli(argv: string[] = hideBin(process.argv)): Argv {
  return yargs(argv)
    .scriptName('cli-context')
    .option('project-dir', { type: 'string', default: process.cwd() })
    .middleware((args) => {
      // DEC-0427: a configured non-files backend must resolve before any subcommand runs;
      // KnowledgeBackendError propagates and the command exits non-zero (fail closed).
      // check-backend reports that failure itself (AISDLC-1433).
      if (args._[0] === 'check-backend') return;
      const projectDir = String(args['project-dir']);
      const config = loadKnowledgeConfig(projectDir);
      if (config.backend === DEFAULT_KNOWLEDGE_BACKEND) return;
      try {
        openKnowledgeStore(config, projectDir);
      } catch (err) {
        // A backend picked by the git-ignored override still fails closed; say where it came from.
        if (!config.override || !(err instanceof KnowledgeBackendError)) throw err;
        throw new KnowledgeBackendError(`${err.message} (configured via ${config.override})`);
      }
    })
    .command(
      'validate',
      'Validate knowledge entries and the ontology',
      (y) => y.option('strict', { type: 'boolean', default: false }),
      (args) => {
        const report = validateKnowledge(String(args['project-dir']));
        for (const f of report.errors) process.stderr.write(`error: ${f.file}: ${f.message}\n`);
        for (const f of report.warnings) process.stderr.write(`warning: ${f.file}: ${f.message}\n`);
        process.stdout.write(
          `${report.entries} entries, ${report.errors.length} errors, ${report.warnings.length} warnings\n`,
        );
        if (report.errors.length > 0 || (args.strict && report.warnings.length > 0)) {
          process.exitCode = 1;
        }
      },
    )
    .command(
      'vocab',
      'Add to or list the store vocabulary at run time: add-type, add-relation, add-trunk, alias, rename, merge, list, propose, proposals, accept, reject, rescore, report',
      (y) => {
        let b = y;
        for (const route of Object.keys(VOCAB_ROUTES)) {
          b = b.command(
            `${route} <name>`,
            `Add a ${VOCAB_ROUTES[route]} term (definition and example required)`,
            (z) =>
              z
                .positional('name', { type: 'string', demandOption: true })
                .option('definition', { type: 'string', describe: 'One-line definition' })
                .option('example', { type: 'string', describe: 'One example' }),
            (args) =>
              runVocab(String(args['project-dir']), route, {
                name: String(args.name),
                definition: args.definition,
                example: args.example,
              }),
          );
        }
        return b
          .command(
            'alias <alias>',
            'Add an alias to the store (default) or to a term via --on <kind>:<name>',
            (z) =>
              z
                .positional('alias', { type: 'string', demandOption: true })
                .option('on', { type: 'string', default: 'store' }),
            (args) =>
              runVocab(String(args['project-dir']), 'alias', {
                alias: String(args.alias),
                on: args.on,
              }),
          )
          .command(
            'rename <name> <to>',
            'Rename a type, relation or trunk; entries are re-pointed and the old name kept as an alias',
            (z) =>
              z
                .positional('name', { type: 'string', demandOption: true })
                .positional('to', { type: 'string', demandOption: true })
                .option('kind', {
                  type: 'string',
                  default: 'type',
                  describe: 'type|relation|trunk',
                }),
            (args) =>
              runVocab(String(args['project-dir']), 'rename', {
                name: String(args.name),
                to: String(args.to),
                kind: args.kind,
              }),
          )
          .command(
            'merge <name> <into>',
            'Merge a type, relation or trunk into another; entries are re-pointed and the name kept as an alias',
            (z) =>
              z
                .positional('name', { type: 'string', demandOption: true })
                .positional('into', { type: 'string', demandOption: true })
                .option('kind', {
                  type: 'string',
                  default: 'type',
                  describe: 'type|relation|trunk',
                }),
            (args) =>
              runVocab(String(args['project-dir']), 'merge', {
                name: String(args.name),
                to: String(args.into),
                kind: args.kind,
              }),
          )
          .command(
            'list',
            'Print the effective vocabulary',
            (z) => z,
            (args) => runVocab(String(args['project-dir']), 'list', {}),
          )
          .command(
            'propose <name>',
            'Propose a term; the store scores it and the store bands decide',
            (z) =>
              z
                .positional('name', { type: 'string', demandOption: true })
                .option('kind', {
                  type: 'string',
                  default: 'type',
                  describe: 'type|relation|trunk',
                })
                .option('definition', { type: 'string' })
                .option('example', { type: 'string' })
                .option('entry', { type: 'string', array: true, describe: 'Entry id waiting' })
                .option('score', { type: 'number', describe: 'Proposer score, 0 to 1' }),
            (args) =>
              runProposal(String(args['project-dir']), 'propose', {
                name: String(args.name),
                kind: args.kind,
                definition: args.definition,
                example: args.example,
                entries: args.entry as string[] | undefined,
                score: args.score,
              }),
          )
          .command(
            'proposals',
            'List proposals with status; pending ones await a human',
            (z) => z,
            (args) => runProposal(String(args['project-dir']), 'proposals', {}),
          )
          .command(
            'accept <proposal>',
            'Accept a pending proposal (human only)',
            (z) => z.positional('proposal', { type: 'string', demandOption: true }),
            (args) =>
              runProposal(String(args['project-dir']), 'accept', { id: String(args.proposal) }),
          )
          .command(
            'reject <proposal>',
            'Reject a pending proposal (human only)',
            (z) => z.positional('proposal', { type: 'string', demandOption: true }),
            (args) =>
              runProposal(String(args['project-dir']), 'reject', { id: String(args.proposal) }),
          )
          .command(
            'rescore <proposal>',
            'Recompute a proposal score from the log and compare it with the recorded one',
            (z) => z.positional('proposal', { type: 'string', demandOption: true }),
            (args) =>
              runProposal(String(args['project-dir']), 'rescore', { id: String(args.proposal) }),
          )
          .command(
            'report',
            'Monthly vocabulary report from the knowledge log: new types, auto-created types later changed, merge candidates (moves no band)',
            (z) =>
              z
                .option('since', { type: 'string', describe: 'Only changes on or after this date' })
                .option('json', { type: 'boolean', default: false }),
            (args) => {
              const { trackedAbs, store } = knowledgeCtx(String(args['project-dir']));
              const report = buildVocabReport(
                readKnowledgeLog(trackedAbs),
                storeOntology(store, trackedAbs).ontology,
                { since: args.since },
              );
              process.stdout.write(
                args.json
                  ? `${JSON.stringify(report)}\n`
                  : `${renderVocabReport(report).join('\n')}\n`,
              );
            },
          )
          .demandCommand(1);
      },
      () => undefined,
    )
    .command(
      'index',
      'Rebuild the retrieval index from the knowledge entries on disk',
      (y) => y,
      async (args) => {
        try {
          const n = await rebuildIndex(String(args['project-dir']));
          recordRebuildOutcome(String(args['project-dir']));
          process.stdout.write(`indexed ${n} entries\n`);
        } catch (err) {
          recordRebuildOutcome(String(args['project-dir']), (err as Error).message);
          process.stderr.write(`error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    )
    .command(
      'sync',
      "Run the knowledge backend's sync, rebuild the index and record the outcome",
      (y) => y,
      async (args) => {
        const r = await runKnowledgeSync(String(args['project-dir']));
        process.stdout.write(`${JSON.stringify(r)}\n`);
        if (!r.ok) process.exitCode = 1;
      },
    )
    .command(
      'status',
      'Print the knowledge backend sync status: queued, rejected, dropped and refused (when the backend reports them), last sync time and error; without backend sync, whether the retrieval index is current, behind or missing',
      (y) => y,
      async (args) => {
        try {
          const projectDir = String(args['project-dir']);
          const r = await knowledgeSyncStatus(projectDir);
          // The files backend has no sync; what can fall behind there is the retrieval index.
          const index = r.supported ? {} : { index: indexState(projectDir) };
          process.stdout.write(`${JSON.stringify({ ...r, ...index })}\n`);
        } catch (err) {
          process.stdout.write(
            `${JSON.stringify({ ok: false, supported: true, error: (err as Error).message })}\n`,
          );
          process.exitCode = 1;
        }
      },
    )
    .command(
      'query <text>',
      'Query the retrieval index',
      (y) =>
        y
          .positional('text', { type: 'string', demandOption: true })
          .option('budget', { type: 'number', describe: 'Max total tokens returned' })
          .option('min-score', { type: 'number', default: 0, describe: 'Relevance floor (0..1)' })
          .option('session', {
            type: 'string',
            describe: 'Skip entries already loaded in this session',
          })
          .option('moment', {
            type: 'string',
            describe: 'Injection moment recorded in the ledger',
          }),
      async (args) => {
        try {
          const refresh = refreshIndexIfBehind(String(args['project-dir']));
          if (refresh && refresh.state !== 'current') {
            process.stderr.write(
              `retrieval index is ${refresh.state}${refresh.started ? '; rebuild started' : ''}${
                refresh.lastError ? `; last rebuild failed: ${refresh.lastError}` : ''
              }\n`,
            );
          }
          const hits = await queryIndex(String(args['project-dir']), {
            text: String(args.text),
            budget: args.budget,
            minScore: args['min-score'] as number,
            sessionId: args.session,
            moment: args.moment,
          });
          process.stdout.write(`${JSON.stringify({ results: hits }, null, 2)}\n`);
        } catch (err) {
          process.stderr.write(`error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    )
    .command(
      'related <id>',
      'List entries related to <id> over typed relation edges',
      (y) =>
        y
          .positional('id', { type: 'string', demandOption: true })
          .option('depth', { type: 'number', default: 2, describe: 'Hops to follow' })
          .option('type', {
            type: 'string',
            array: true,
            describe: 'Relation type to follow (repeatable); default all',
          })
          .option('direction', {
            type: 'string',
            choices: ['out', 'in', 'both'] as const,
            default: 'out',
            describe: 'out follows id -> target, in follows target -> id',
          })
          .option('json', { type: 'boolean', default: false }),
      async (args) => {
        try {
          const hits = await relatedEntries(String(args['project-dir']), String(args.id), {
            depth: args.depth,
            types: (args.type as string[] | undefined) ?? [],
            direction: args.direction as 'out' | 'in' | 'both',
          });
          if (args.json) {
            process.stdout.write(`${JSON.stringify({ id: args.id, related: hits }, null, 2)}\n`);
          } else {
            for (const h of hits) {
              const arrow =
                h.direction === 'out'
                  ? `${h.from} -${h.type}-> ${h.id}`
                  : `${h.id} -${h.type}-> ${h.from}`;
              process.stdout.write(`${h.id}\t${h.type}\tdepth ${h.depth}\t${arrow}\n`);
            }
          }
        } catch (err) {
          process.stderr.write(`error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    )
    .command(
      'graph [id]',
      'Print the relation subgraph as mermaid, dot or json',
      (y) =>
        y
          .positional('id', { type: 'string', describe: 'Entry to centre the subgraph on' })
          .option('depth', { type: 'number', default: 2, describe: 'Hops from <id>' })
          .option('trunk', { type: 'string', describe: 'Every entry of this trunk' })
          .option('type', { type: 'string', describe: 'Every entry of this entry type' })
          .option('relation', {
            type: 'string',
            array: true,
            describe: 'Keep only this relation type (repeatable)',
          })
          .option('format', {
            type: 'string',
            choices: ['mermaid', 'dot', 'json'] as const,
            default: 'mermaid',
          }),
      async (args) => {
        try {
          if (!args.id && !args.trunk && !args.type) {
            throw new Error(
              'give an <id> (with --depth), --trunk or --type to select the subgraph',
            );
          }
          const graph = await buildGraph(String(args['project-dir']), {
            id: args.id,
            depth: args.depth,
            trunk: args.trunk,
            type: args.type,
            relations: (args.relation as string[] | undefined) ?? [],
          });
          process.stdout.write(
            `${renderGraph(graph, args.format as 'mermaid' | 'dot' | 'json')}\n`,
          );
        } catch (err) {
          process.stderr.write(`error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    )
    .command(
      'eval',
      'Score the golden set: recall at 5, MRR, nDCG; --gate enforces the ranking gate',
      (y) =>
        y
          .option('set', { type: 'string', choices: ['golden', 'synthetic'], default: 'golden' })
          .option('gate', { type: 'boolean', default: false })
          .option('update-baseline', {
            type: 'string',
            describe: 'Store the golden recall at 5 as the baseline for this release label',
          }),
      async (args) => {
        try {
          const projectDir = String(args['project-dir']);
          const synthetic = args.set === 'synthetic';
          const questions: EvalQuestion[] = synthetic
            ? readSynthetic(projectDir).map((q) => ({
                id: q.key,
                question: q.question,
                relevant: new Map([[q.entryId, 1]]),
              }))
            : loadGolden(projectDir);
          const rank = async (text: string): Promise<string[]> =>
            (await queryIndex(projectDir, { text, limit: 10 })).map((h) => h.id);
          const report = await runEval(questions, liveEntryIds(projectDir), rank);
          process.stdout.write(
            `${JSON.stringify(
              {
                set: args.set,
                scored: report.scored,
                retired: report.retired,
                recallAt5: report.recallAt5,
                mrr: report.mrr,
                ndcgAt5: report.ndcgAt5,
              },
              null,
              2,
            )}\n`,
          );
          if (synthetic) return; // report only, never gates
          if (args['update-baseline']) {
            writeBaseline(projectDir, {
              release: String(args['update-baseline']),
              recallAt5: report.recallAt5,
            });
            process.stdout.write(`baseline written to ${BASELINE_PATH}\n`);
          }
          if (args.gate) {
            if (report.scored === 0) {
              process.stdout.write('warning: no scoreable golden questions; gate skipped\n');
              return;
            }
            const gate = evaluateGate(
              report.recallAt5,
              loadEvaluationConfig(projectDir),
              readBaseline(projectDir),
            );
            for (const f of gate.failures) process.stderr.write(`error: ${f}\n`);
            if (!gate.ok) process.exitCode = 1;
          }
        } catch (err) {
          process.stderr.write(`error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    )
    .command(
      'mine [transcripts..]',
      'Mine scrubbed, de-duplicated questions from transcripts into the evaluator-only quarantine',
      (y) => y.positional('transcripts', { type: 'string', array: true, default: [] }),
      (args) => {
        const files = (args.transcripts as string[]).map(String);
        const r = mineQuestions(
          String(args['project-dir']),
          files.map((f) => readFileSync(f, 'utf-8')),
        );
        process.stdout.write(`${r.written} written, ${r.duplicates} duplicates\n`);
      },
    )
    .command(
      'synthesize',
      'Generate one synthetic question per entry into the evaluator-only quarantine',
      (y) => y,
      (args) => {
        const projectDir = String(args['project-dir']);
        const { verify } = knowledgeCtx(projectDir);
        const store = openKnowledgeStore(verify.config, projectDir);
        const n = writeSynthetic(projectDir, generateSynthetic(toEntries(store.list('all'))));
        process.stdout.write(`${n} synthetic questions written\n`);
      },
    )
    .command(
      'citation-rate',
      'Report the share of injected entries later cited (report only, never gates)',
      (y) =>
        y
          .option('text-file', {
            type: 'string',
            describe: 'Session output text; defaults to stdin',
          })
          .option('session', { type: 'string', array: true, describe: 'Defaults to all ledgers' }),
      (args) => {
        const projectDir = String(args['project-dir']);
        const text = readFileSync((args['text-file'] as string | undefined) ?? 0, 'utf-8');
        const sessions = (args.session as string[] | undefined) ?? sessionIds(projectDir);
        process.stdout.write(`${renderCitationRate(citationRate(projectDir, sessions, text))}\n`);
      },
    )
    .command(
      'session-reset <session>',
      'Reset the session load ledger (/clear); pre-marked entries stay loaded',
      (y) => y.positional('session', { type: 'string', demandOption: true }),
      (args) => {
        try {
          resetSession(String(args['project-dir']), String(args.session));
        } catch (err) {
          process.stderr.write(`error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    )
    .command(
      'session-compact <session>',
      'Rebuild the session load ledger from a compaction summary (PreCompact)',
      (y) =>
        y
          .positional('session', { type: 'string', demandOption: true })
          .option('summary-file', { type: 'string', describe: 'Defaults to stdin' }),
      (args) => {
        try {
          const summary = readFileSync((args['summary-file'] as string | undefined) ?? 0, 'utf-8');
          const r = compactSession(String(args['project-dir']), String(args.session), summary);
          process.stdout.write(`${r.kept} kept, ${r.dropped} eligible again\n`);
        } catch (err) {
          process.stderr.write(`error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    )
    .command(
      'check-scope',
      'Fail when protected knowledge could enter the repository',
      (y) =>
        y.option('rev', {
          type: 'string',
          array: true,
          describe:
            'git rev-list argument selecting the pushed commits (repeatable, e.g. <sha> ^<remote-sha>); every commit is scanned, not just HEAD',
        }),
      (args) => {
        const projectDir = String(args['project-dir']);
        const config = loadKnowledgeConfig(projectDir);
        const violations = checkKnowledgeScope(projectDir, config);
        const revs = (args.rev as string[] | undefined) ?? [];
        if (revs.length > 0) violations.push(...checkKnowledgeScopeRange(projectDir, revs, config));
        for (const v of violations) process.stderr.write(`error: ${v}\n`);
        if (violations.length > 0) process.exitCode = 1;
      },
    )
    .command(
      'check-backend',
      'Report whether the knowledge backend resolves, opens, and its local paths are git-ignored',
      (y) => y.option('format', { type: 'string', choices: ['text', 'json'], default: 'text' }),
      (args) => {
        const report = checkKnowledgeBackend(String(args['project-dir']));
        const bad = report.localPaths.filter((p) => p.inRepo && !p.ignored);
        if (args.format === 'json') {
          process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        } else {
          process.stdout.write(
            `backend ${report.backend}: ${report.opened ? 'opens' : 'does not open'}, ${
              report.localPaths.length
            } local path(s)${report.override ? `, override ${report.override} in effect` : ''}\n`,
          );
          if (report.error) process.stderr.write(`error: ${report.error}\n`);
          for (const p of bad) process.stderr.write(`error: ${p.path} is not git-ignored\n`);
        }
        if (!report.opened || report.error !== null || bad.length > 0) process.exitCode = 1;
      },
    )
    .command(
      'check-pr-body',
      'Fail when a PR body cites a protected knowledge entry',
      (y) => y.option('body-file', { type: 'string', describe: 'Defaults to stdin' }),
      (args) => {
        const projectDir = String(args['project-dir']);
        const bodyFile = args['body-file'] as string | undefined;
        const body = readFileSync(bodyFile ?? 0, 'utf-8');
        const cited = findProtectedCitations(projectDir, body, loadKnowledgeConfig(projectDir));
        if (cited.length > 0) {
          process.stderr.write(`error: PR body cites protected knowledge: ${cited.join(', ')}\n`);
          process.exitCode = 1;
        }
      },
    )
    .command(
      'ingest-sections <file>',
      'Ingest the ## sections of a markdown file, or of every *.md under a directory, as knowledge entries',
      (y) =>
        y
          .positional('file', { type: 'string', demandOption: true })
          .option('heading', { type: 'string', array: true })
          .option('observed', { type: 'string', default: now().toISOString().slice(0, 10) }),
      async (args) => {
        const projectDir = String(args['project-dir']);
        const config = loadKnowledgeConfig(projectDir);
        const trackedAbs = isAbsolute(config.trackedRoot)
          ? config.trackedRoot
          : join(projectDir, config.trackedRoot);
        const store = openKnowledgeStore(
          { ...backendSelection(config), trackedRoot: trackedAbs },
          projectDir,
        );
        const { ontology } = storeOntology(store, trackedAbs);
        const target = String(args.file);
        const entries = markdownFilesUnder(projectDir, target).flatMap((file) =>
          sectionsToEntries(readFileSync(join(projectDir, file), 'utf-8'), ontology, {
            source: file,
            observed: String(args.observed),
            headings: args.heading as string[] | undefined,
          }),
        );
        const { principal } = resolveActor(projectDir);
        const counts = await ingestSectionEntries(store, entries, {
          projectDir,
          principal,
          report: (line) => process.stderr.write(`${line}\n`),
        });
        reportIngest(counts, ['created', 'updated', 'unchanged']);
      },
    )
    .command(
      'ingest',
      'Ingest RFCs, reviews, orchestrator events, backlog tasks or a generated JSON file as knowledge entries',
      (y) =>
        y
          .option('source', { type: 'string', choices: INGEST_SOURCES, demandOption: true })
          .option('events-file', { type: 'string', describe: 'Orchestrator _events.jsonl path' })
          .option('file', {
            type: 'string',
            describe:
              'JSON array of {id, trunk, type, value, source, proof} records for --source generated (required there). Reads a file you name; outside the enterprise gate',
          })
          .option('observed', { type: 'string', default: now().toISOString().slice(0, 10) }),
      async (args) => {
        const projectDir = String(args['project-dir']);
        const config = loadKnowledgeConfig(projectDir);
        const trackedRootAbs = isAbsolute(config.trackedRoot)
          ? config.trackedRoot
          : join(projectDir, config.trackedRoot);
        const store = openKnowledgeStore(
          { ...backendSelection(config), trackedRoot: trackedRootAbs },
          projectDir,
        );
        const r = await ingestSource(args.source as IngestSource, {
          ...backendSelection(config),
          projectDir,
          trackedRootAbs,
          ontology: storeOntology(store, trackedRootAbs).ontology,
          observed: String(args.observed),
          eventsFile: args['events-file'] as string | undefined,
          generatedFile: args.file as string | undefined,
          allowlistedCommands: config.allowlistedCommands,
          actor: resolveActor(projectDir),
        });
        reportIngest(r, ['created', 'updated', 'unchanged']);
      },
    )
    .command(
      'ingest-memory',
      'Ingest the auto-memory folder as protected `memory` trunk entries (AISDLC-783)',
      (y) =>
        y
          .option('dir', { type: 'string', describe: 'Memory folder (default: resolved setting)' })
          .option('observed', { type: 'string', default: now().toISOString().slice(0, 10) }),
      async (args) => {
        try {
          const projectDir = String(args['project-dir']);
          const memoryDir = (args.dir as string | undefined) ?? resolveMemoryDir({ projectDir });
          const r = await ingestMemoryForProject(
            projectDir,
            memoryDir,
            String(args.observed),
            resolveActor(projectDir).principal,
          );
          reportIngest(r, ['created', 'updated', 'unchanged', 'superseded', 'skipped']);
        } catch (err) {
          process.stderr.write(`error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    )
    .command(
      'mark-recalled <session> [notes..]',
      'Mark memory notes the harness recall surfaced as loaded in the session ledger',
      (y) =>
        y
          .positional('session', { type: 'string', demandOption: true })
          .positional('notes', { type: 'string', array: true, default: [] })
          .option('dir', { type: 'string', describe: 'Memory folder (default: resolved setting)' }),
      (args) => {
        try {
          const projectDir = String(args['project-dir']);
          const memoryDir = (args.dir as string | undefined) ?? resolveMemoryDir({ projectDir });
          const n = recordHarnessRecall(
            projectDir,
            String(args.session),
            memoryDir,
            (args.notes as string[]).map(String),
          );
          process.stdout.write(`${n} marked loaded\n`);
        } catch (err) {
          process.stderr.write(`error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    )
    .command(
      'promote <id>',
      'Promote an entry: specialist via a verified proof, canonical only by a human',
      (y) =>
        y
          .positional('id', { type: 'string', demandOption: true })
          .option('proof', {
            type: 'string',
            describe: '<kind>:<value> from the ontology vocabulary',
          })
          .option('to', {
            type: 'string',
            choices: ['specialist', 'canonical'],
            default: 'specialist',
          }),
      async (args) => {
        const ctx = knowledgeCtx(String(args['project-dir']));
        const r = await promoteEntry(
          ctx.verify.config,
          ctx.trackedAbs,
          String(args.id),
          {
            to: args.to as 'specialist' | 'canonical',
            proof: args.proof as string | undefined,
            ...resolveActor(String(args['project-dir'])),
          },
          ctx.verify,
        );
        reportWrite(r, r.reason);
      },
    )
    .command(
      'confirm <id>',
      'Confirm an entry: confidence moves 30 percent toward the value; authority is unchanged',
      (y) =>
        y
          .positional('id', { type: 'string', demandOption: true })
          .option('confidence', { type: 'number', default: 1 })
          .option('observed', { type: 'string', default: now().toISOString().slice(0, 10) }),
      async (args) => {
        const ctx = knowledgeCtx(String(args['project-dir']));
        const r = await confirmEntry(
          ctx.verify.config,
          ctx.trackedAbs,
          String(args.id),
          Number(args.confidence),
          resolveActor(String(args['project-dir'])),
          String(args.observed),
          ctx.verify.projectDir,
        );
        reportWrite(r, `confidence ${String(r.confidence)}`);
      },
    )
    .command(
      'correct <id>',
      'Correct an entry value in place',
      (y) =>
        y
          .positional('id', { type: 'string', demandOption: true })
          .option('value', { type: 'string', demandOption: true })
          .option('observed', { type: 'string', default: now().toISOString().slice(0, 10) }),
      async (args) => {
        const ctx = knowledgeCtx(String(args['project-dir']));
        const r = await correctEntry(
          ctx.verify.config,
          ctx.trackedAbs,
          String(args.id),
          String(args.value),
          resolveActor(String(args['project-dir'])),
          String(args.observed),
          ctx.verify.projectDir,
        );
        reportWrite(r, `corrected ${String(args.id)}`);
      },
    )
    .command(
      'supersede <old> <new>',
      'Create <new> from <old> with a new value, superseding <old>; the old entry is kept and marked superseded',
      (y) =>
        y
          .positional('old', { type: 'string', demandOption: true })
          .positional('new', { type: 'string', demandOption: true })
          .option('value', { type: 'string', demandOption: true })
          .option('observed', { type: 'string', default: now().toISOString().slice(0, 10) }),
      async (args) => {
        const ctx = knowledgeCtx(String(args['project-dir']));
        const r = await supersedeEntry(
          ctx.verify.config,
          ctx.trackedAbs,
          String(args.old),
          String(args.new),
          String(args.value),
          resolveActor(String(args['project-dir'])),
          String(args.observed),
          ctx.verify.projectDir,
        );
        reportWrite(r, `${String(args.new)} supersedes ${String(args.old)}`);
      },
    )
    .command(
      'coverage',
      'Print the coverage score, the tagged gap list and the staleness queue',
      (y) => y,
      (args) => {
        const ctx = knowledgeCtx(String(args['project-dir']));
        const d = buildDashboard(
          toEntries(
            openKnowledgeStore(
              { ...backendSelection(ctx.verify.config), trackedRoot: ctx.trackedAbs },
              ctx.verify.projectDir,
            ).list('tracked'),
          ),
          ctx.verify.ontology.trunks,
        );
        process.stdout.write(`${renderDashboard(d).join('\n')}\n`);
      },
    )
    .command(
      'audit',
      'List every promotion with its proof',
      (y) => y,
      (args) => {
        const ctx = knowledgeCtx(String(args['project-dir']));
        const lines = auditLines(readKnowledgeLog(ctx.trackedAbs));
        process.stdout.write(lines.length > 0 ? `${lines.join('\n')}\n` : 'no promotions\n');
      },
    )
    .command(
      'refute <id>',
      'Refute an entry: drops it to inferred and logs the reason',
      (y) =>
        y
          .positional('id', { type: 'string', demandOption: true })
          .option('reason', { type: 'string', demandOption: true }),
      async (args) => {
        const ctx = knowledgeCtx(String(args['project-dir']));
        const r = await refuteEntry(
          ctx.verify.config,
          ctx.trackedAbs,
          String(args.id),
          String(args.reason),
          resolveActor(String(args['project-dir'])),
          ctx.verify.projectDir,
        );
        reportWrite(r, `refuted ${String(args.id)}`);
      },
    )
    .command(
      'reobserve <id>',
      'Re-observe an entry: confidence moves 30 percent toward the new value',
      (y) =>
        y
          .positional('id', { type: 'string', demandOption: true })
          .option('confidence', { type: 'number', demandOption: true })
          .option('observed', { type: 'string', default: now().toISOString().slice(0, 10) }),
      async (args) => {
        const ctx = knowledgeCtx(String(args['project-dir']));
        const r = await reobserveEntry(
          ctx.verify.config,
          ctx.trackedAbs,
          String(args.id),
          Number(args.confidence),
          resolveActor(String(args['project-dir'])),
          String(args.observed),
          ctx.verify.projectDir,
        );
        reportWrite(r, `confidence ${String(r.confidence)}`);
      },
    )
    .command(
      'capture <id>',
      'Capture a fact from a data-room document as a protected entry with a citation',
      (y) =>
        y
          .positional('id', { type: 'string', demandOption: true })
          .option('value', { type: 'string', demandOption: true })
          .option('source-doc', { type: 'string', demandOption: true })
          .option('observed', { type: 'string', default: now().toISOString().slice(0, 10) }),
      async (args) => {
        const projectDir = String(args['project-dir']);
        const r = await captureFactForProject(projectDir, {
          id: String(args.id),
          value: String(args.value),
          sourceDoc: String(args['source-doc']),
          observed: String(args.observed),
          principal: resolveActor(projectDir).principal,
        });
        reportWrite(r, `captured ${r.file}`);
      },
    )
    .command(
      'create',
      'Create one entry from JSON on stdin ({fields, body?}) through the knowledge store; prints the WriteResult',
      (y) =>
        y
          .option('input', { type: 'string', describe: 'Read the JSON from this file, not stdin' })
          .option('propose', {
            type: 'boolean',
            default: false,
            describe:
              'When the type, relation or trunk is unknown, propose it (needs --definition and --example)',
          })
          .option('definition', { type: 'string', describe: 'Definition for --propose' })
          .option('example', { type: 'string', describe: 'Example for --propose' }),
      async (args) => {
        const projectDir = String(args['project-dir']);
        const fail = (reason: string): void => {
          process.stdout.write(
            `${JSON.stringify({ id: '', path: '', created: false, status: 'rejected', reason })}\n`,
          );
          process.exitCode = 1;
        };
        let entry: { fields: Record<string, unknown>; body: string };
        try {
          entry = parseCreateInput(readFileSync((args.input as string | undefined) ?? 0, 'utf-8'));
        } catch (err) {
          fail(`malformed input: ${(err as Error).message}`);
          return;
        }
        let ctx = knowledgeCtx(projectDir);
        const actor = resolveActor(projectDir);
        const { fields } = entry;
        // An agent writes agent entries: the OQ-3 caps (inferred, 0.85, reverify) apply.
        if (actor.by === 'agent') fields.writtenBy = 'agent';
        if (fields.contentHash === undefined && typeof fields.value === 'string') {
          fields.contentHash = hashValue(fields.value);
        }
        let errors = validateEntryFields(fields, ctx.verify.ontology);
        if (errors.length > 0 && args.propose) {
          const unknown = unknownTerms(fields, ctx.verify.ontology);
          if (unknown.length > 0) {
            const stop = await proposeUnknownTerms(
              ctx.store,
              unknown,
              {
                definition: args.definition as string | undefined,
                example: args.example as string | undefined,
                entry: String(fields.id ?? ''),
              },
              actor.principal,
            );
            if (stop) {
              fail(stop);
              return;
            }
            // Every term was created: reload the vocabulary and validate again.
            ctx = knowledgeCtx(projectDir);
            errors = validateEntryFields(fields, ctx.verify.ontology);
          }
        }
        if (errors.length > 0) {
          fail(`invalid entry: ${errors.join('; ')}`);
          return;
        }
        const scope = fields.scope === 'protected' ? 'protected' : 'tracked';
        const r = await ctx.store.create(entry, { scope, principal: actor.principal });
        process.stdout.write(`${JSON.stringify(r)}\n`);
        if (r.status === 'rejected' || r.status === 'conflict') process.exitCode = 1;
      },
    )
    .command(
      'list',
      'List entries from the knowledge store, filtered by trunk, type, status, authority and root',
      (y) =>
        y
          .option('json', { type: 'boolean', default: false })
          .option('scope', {
            type: 'string',
            choices: ['tracked', 'protected', 'all'],
            default: 'tracked',
            describe: 'Store root to list',
          })
          .option('trunk', { type: 'string' })
          .option('type', { type: 'string' })
          .option('status', { type: 'string', describe: 'Entries without a status are active' })
          .option('authority', { type: 'string' }),
      (args) => {
        const { store } = knowledgeCtx(String(args['project-dir']));
        const entries = filterEntries(store.list(args.scope as ListScope), {
          trunk: args.trunk as string | undefined,
          type: args.type as string | undefined,
          status: args.status as string | undefined,
          authority: args.authority as string | undefined,
        });
        if (args.json) {
          process.stdout.write(`${JSON.stringify(entries.map(entryJson), null, 2)}\n`);
          return;
        }
        for (const e of entries) {
          const f = e.fields;
          process.stdout.write(
            `${String(f.id)}\t${e.scope}\t${String(f.trunk)}\t${String(f.type)}\t${String(
              f.authority,
            )}\t${String(f.status ?? 'active')}\n`,
          );
        }
      },
    )
    .command(
      'get <id>',
      'Print one entry from the knowledge store, or a record read from its layer (DEC-NNNN)',
      (y) =>
        y
          .positional('id', { type: 'string', demandOption: true })
          .option('json', { type: 'boolean', default: false }),
      (args) => {
        const projectDir = String(args['project-dir']);
        const record = layerRecord(projectDir, String(args.id));
        if (record) {
          const json = layerJson(record);
          process.stdout.write(
            args.json
              ? `${JSON.stringify(json, null, 2)}\n`
              : `---\n${dump({ ...(json.fields as object), layer: record.layer })}---\n${record.text}\n`,
          );
          return;
        }
        const { store } = knowledgeCtx(projectDir);
        const e = store.get(String(args.id));
        if (!e) {
          process.stderr.write(`error: no knowledge entry with id '${String(args.id)}'\n`);
          process.exitCode = 1;
          return;
        }
        process.stdout.write(
          args.json
            ? `${JSON.stringify({ ...entryJson(e), layer: STORE_LAYER }, null, 2)}\n`
            : `---\n${dump(e.fields)}---\n${e.body}`,
        );
      },
    )
    .command(
      'export',
      'Print entries safe to share: the protected partition is excluded by scope',
      (y) =>
        y
          .option('trunk', { type: 'string' })
          .option('type', { type: 'string' })
          .option('query', { type: 'string', describe: 'Case-insensitive text match' })
          .option('format', { type: 'string', choices: ['json', 'markdown'], default: 'json' }),
      (args) => {
        const projectDir = String(args['project-dir']);
        const config = loadKnowledgeConfig(projectDir);
        const store = openKnowledgeStore(
          { ...backendSelection(config), trackedRoot: config.trackedRoot },
          projectDir,
        );
        const shared = filterExportable(exportableEntries(toEntries(store.list('tracked'))), {
          trunk: args.trunk,
          type: args.type,
          query: args.query,
        });
        process.stdout.write(
          args.format === 'markdown'
            ? entriesToMarkdown(shared)
            : `${JSON.stringify(shared, null, 2)}\n`,
        );
      },
    )
    .demandCommand(1, 'A subcommand is required. Run with --help for the list.')
    .strict()
    .help()
    .version(false);
}

export async function runContextCli(): Promise<void> {
  await buildContextCli().parseAsync();
}
