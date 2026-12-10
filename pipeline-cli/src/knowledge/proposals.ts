/**
 * Vocabulary proposals (AISDLC-1539.3, DEC-0473, DEC-0474): a writer whose data fits no type
 * proposes one; the store scores the proposal by text comparison (no model call) and the
 * per-store bands decide it. The log is the only record: pending state, scores and inputs are
 * all derived from `proposed` and `proposal-*` events, so `rescore` needs nothing else.
 */
import type { KnowledgeEvent } from './log.js';
import type { Ontology, VocabKind } from './ontology.js';

/** Weights and bands, stored beside the vocabulary (`proposals:` in `ontology.yaml`). */
export interface ProposalSettings {
  weights: { distinctness: number; demand: number };
  bands: { upper: number; lower: number };
}

export const DEFAULT_PROPOSAL_SETTINGS: ProposalSettings = {
  weights: { distinctness: 0.6, demand: 0.4 },
  bands: { upper: 0.9, lower: 0.7 },
};

/** What can be proposed. `proofKinds` is accepted only to be refused (RFC-0053, 2026-12-09). */
export type ProposalKind = VocabKind | 'proofKinds';

export type ProposalBand = 'upper' | 'middle' | 'lower';
export type ProposalOutcome = 'created' | 'pending' | 'dropped' | 'refused';

export interface ProposalInput {
  kind: ProposalKind;
  name: string;
  definition?: string;
  example?: string;
  /** Entries waiting for the type: an id, or an id with its writer. */
  waiting?: Array<string | { id: string; writer?: string }>;
  /** The proposer's own score, 0 to 1; the lower of it and the store score decides. */
  proposerScore?: number;
}

/** The scorer inputs recorded on the `proposed` event. */
export interface ScoreInputs {
  distinctness: number;
  demand: number;
  entries: number;
  writers: number;
  /** The closest existing type, alias or pending proposal and its similarity. */
  nearest?: { name: string; similarity: number };
}

/** The `detail` payload of a `proposed` event. */
export interface ProposalRecord {
  proposal: string;
  kind: ProposalKind;
  name: string;
  definition?: string;
  example?: string;
  waiting: string[];
  proposerScore?: number;
  outcome: ProposalOutcome;
  /** Present unless refused. */
  score?: number;
  effectiveScore?: number;
  band?: ProposalBand;
  inputs?: ScoreInputs;
  settings?: ProposalSettings;
  reason?: string;
  reuse?: string;
}

export const REUSE_SIMILARITY = 0.4;
const ENTRIES_FOR_FULL_DEMAND = 5;
const WRITERS_FOR_FULL_DEMAND = 3;

const STOP = new Set(
  'a an the of or and to for in is are that who which with on by as at it its be from this'.split(
    ' ',
  ),
);

const stem = (t: string): string => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t);

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t !== '' && !STOP.has(t))
      .map(stem),
  );
}

function trigrams(s: string): Map<string, number> {
  const padded = `  ${[...tokens(s)].join(' ')} `;
  const out = new Map<string, number>();
  for (let i = 0; i + 3 <= padded.length; i++) {
    const g = padded.slice(i, i + 3);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

function dice(a: string, b: string): number {
  const x = trigrams(a);
  const y = trigrams(b);
  let shared = 0;
  let total = 0;
  for (const n of x.values()) total += n;
  for (const n of y.values()) total += n;
  for (const [g, n] of x) shared += Math.min(n, y.get(g) ?? 0);
  return total === 0 ? 0 : (2 * shared) / total;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared);
}

/** Similarity 0..1 of a proposed name and definition to one existing term, by text only. */
export function similarity(
  proposed: { name: string; definition?: string },
  existing: { name: string; definition?: string; aliases?: string[] },
): number {
  const names = [existing.name, ...(existing.aliases ?? [])];
  const exact = names.some((n) => n.toLowerCase() === proposed.name.trim().toLowerCase());
  if (exact) return 1;
  const nameSim = Math.max(...names.map((n) => dice(proposed.name, n)));
  const textSim = jaccard(
    tokens(`${proposed.name} ${proposed.definition ?? ''}`),
    tokens(`${names.join(' ')} ${existing.definition ?? ''}`),
  );
  return Math.max(nameSim, textSim);
}

export interface Candidate {
  name: string;
  definition?: string;
  aliases?: string[];
}

/** Every existing term and alias of a kind in the ontology, as comparison candidates. */
export function candidatesOf(o: Ontology, kind: VocabKind): Candidate[] {
  return o[kind].map((name) => ({ name, ...o.terms?.[kind]?.[name] }));
}

/** Distinctness 1 minus the closest match, and that match when it is close enough to reuse. */
export function distinctness(
  proposed: { name: string; definition?: string },
  against: Candidate[],
): { distinctness: number; nearest?: { name: string; similarity: number } } {
  let best: { name: string; similarity: number } | undefined;
  for (const c of against) {
    const s = similarity(proposed, c);
    if (!best || s > best.similarity) best = { name: c.name, similarity: s };
  }
  const round = (n: number): number => Math.round(n * 1000) / 1000;
  if (!best) return { distinctness: 1 };
  return {
    distinctness: round(1 - best.similarity),
    nearest: { name: best.name, similarity: round(best.similarity) },
  };
}

/** Demand 0..1 from entries waiting and distinct writers. */
export function demand(entries: number, writers: number): number {
  const e = Math.min(entries, ENTRIES_FOR_FULL_DEMAND) / ENTRIES_FOR_FULL_DEMAND;
  const w = Math.min(writers, WRITERS_FOR_FULL_DEMAND) / WRITERS_FOR_FULL_DEMAND;
  return Math.round(((e + w) / 2) * 1000) / 1000;
}

/** Weighted distinctness and demand, 0..1. The single formula `rescore` replays. */
export function combine(
  d: number,
  m: number,
  weights: ProposalSettings['weights'] = DEFAULT_PROPOSAL_SETTINGS.weights,
): number {
  const sum = weights.distinctness + weights.demand;
  return Math.round(((d * weights.distinctness + m * weights.demand) / sum) * 1000) / 1000;
}

/** The band of the lower of the store and proposer scores. Upper 1.0 admits nothing. */
export function bandOf(
  score: number,
  proposerScore: number | undefined,
  bands: ProposalSettings['bands'],
): { band: ProposalBand; effective: number } {
  const effective = Math.min(score, proposerScore ?? score);
  const band = effective > bands.upper ? 'upper' : effective < bands.lower ? 'lower' : 'middle';
  return { band, effective };
}

/** Validate settings; returns errors (empty when fine). */
export function settingsErrors(s: ProposalSettings): string[] {
  const errors: string[] = [];
  const { distinctness: wd, demand: wm } = s.weights;
  if (!(wd >= 0 && wm >= 0 && wd + wm > 0)) {
    errors.push("'proposals.weights' must be non-negative numbers with a positive sum");
  }
  const { upper, lower } = s.bands;
  if (!(lower >= 0 && upper <= 1 && lower <= upper)) {
    errors.push("'proposals.bands' need 0 <= lower <= upper <= 1");
  }
  return errors;
}

/** Parse the `proposals:` document of `ontology.yaml`; absent fields keep the defaults. */
export function parseSettings(raw: unknown): { settings: ProposalSettings; errors: string[] } {
  const d = DEFAULT_PROPOSAL_SETTINGS;
  const o = (raw ?? {}) as { weights?: Record<string, unknown>; bands?: Record<string, unknown> };
  const num = (v: unknown, dflt: number): number => (typeof v === 'number' ? v : dflt);
  const settings: ProposalSettings = {
    weights: {
      distinctness: num(o.weights?.distinctness, d.weights.distinctness),
      demand: num(o.weights?.demand, d.weights.demand),
    },
    bands: { upper: num(o.bands?.upper, d.bands.upper), lower: num(o.bands?.lower, d.bands.lower) },
  };
  const bad = (v: Record<string, unknown> | undefined): boolean =>
    Object.values(v ?? {}).some((x) => typeof x !== 'number');
  const errors =
    bad(o.weights) || bad(o.bands) ? ["ontology: 'proposals' values must be numbers"] : [];
  return { settings, errors: [...errors, ...settingsErrors(settings)] };
}

export interface ProposalState extends ProposalRecord {
  /** `pending` until a human accepts or rejects it. */
  status: 'pending' | 'accepted' | 'rejected' | ProposalOutcome;
}

/** Every proposal in the log, in order, with its status after any human decision. */
export function proposalsFromLog(events: KnowledgeEvent[]): ProposalState[] {
  const out = new Map<string, ProposalState>();
  for (const e of events) {
    if (e.event === 'proposed' && e.detail) {
      try {
        const rec = JSON.parse(e.detail) as ProposalRecord;
        out.set(rec.proposal, { ...rec, status: rec.outcome });
      } catch {
        // skip a malformed line
      }
    } else if (e.event === 'proposal-accepted' || e.event === 'proposal-rejected') {
      const p = out.get(e.id);
      if (p && p.status === 'pending') {
        p.status = e.event === 'proposal-accepted' ? 'accepted' : 'rejected';
      }
    }
  }
  return [...out.values()];
}

/** Recompute a logged proposal's score from its recorded inputs and weights alone. */
export function rescoreRecord(rec: ProposalRecord): { recorded?: number; recomputed?: number } {
  if (!rec.inputs) return {};
  const recomputed = combine(
    rec.inputs.distinctness,
    rec.inputs.demand,
    rec.settings?.weights ?? DEFAULT_PROPOSAL_SETTINGS.weights,
  );
  return { recorded: rec.score, recomputed };
}

/** Completeness: the refusal reason, or null when the proposal is whole. */
export function incompleteReason(p: ProposalInput): string | null {
  if (!p.definition || p.definition.trim() === '') return 'a definition is required';
  if (!p.example || p.example.trim() === '') return 'an example is required';
  return null;
}
