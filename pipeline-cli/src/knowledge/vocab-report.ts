/**
 * Monthly vocabulary report (AISDLC-1539.6): what the vocabulary did, read from the knowledge
 * log and the current ontology. Read-only: nothing here moves a band; the operator does that.
 */
import type { KnowledgeEvent } from './log.js';
import type { Ontology } from './ontology.js';
import {
  candidatesOf,
  DEFAULT_PROPOSAL_SETTINGS,
  proposalsFromLog,
  similarity,
  type ProposalBand,
} from './proposals.js';

export interface NewType {
  ts: string;
  name: string;
  /** `proposal` for a scored proposal, else `manual`. */
  origin: 'proposal' | 'manual';
  score?: number;
  band?: ProposalBand;
  principal?: string;
  /** Created by an agent through a proposal, with no human decision. */
  auto: boolean;
}

export interface TypeChange {
  ts: string;
  name: string;
  change: 'merged' | 'renamed' | 'removed';
  to?: string;
  auto: boolean;
}

export interface MergeCandidate {
  a: string;
  b: string;
  distinctness: number;
}

export interface VocabReport {
  since?: string;
  newTypes: NewType[];
  autoTypeChanges: TypeChange[];
  mergeCandidates: MergeCandidate[];
  upperBand: number;
}

const round = (n: number): number => Math.round(n * 1000) / 1000;

export function buildVocabReport(
  events: KnowledgeEvent[],
  ontology: Ontology,
  opts: { since?: string } = {},
): VocabReport {
  const upperBand = (ontology.proposals ?? DEFAULT_PROPOSAL_SETTINGS).bands.upper;
  const proposals = new Map(proposalsFromLog(events).map((p) => [p.proposal, p]));
  const inWindow = (ts: string): boolean => opts.since === undefined || ts >= opts.since;

  const added = new Map<string, NewType>();
  const newTypes: NewType[] = [];
  for (const e of events) {
    if (e.event !== 'vocab-added' || !e.detail?.startsWith('entryTypes ')) continue;
    const prop = /\bproposal=(\S+)/.exec(e.detail)?.[1];
    const p = prop ? proposals.get(prop) : undefined;
    const origin = /\borigin=proposal\b/.test(e.detail) ? 'proposal' : 'manual';
    const auto = origin === 'proposal' && e.by === 'agent';
    const t: NewType = {
      ts: e.ts,
      name: e.id,
      origin,
      score: p?.score ?? Number(/\bscore=([\d.]+)/.exec(e.detail)?.[1] ?? NaN),
      band: p?.band,
      principal: e.principal,
      auto,
    };
    if (Number.isNaN(t.score)) delete t.score;
    added.set(e.id, t);
    if (inWindow(e.ts)) newTypes.push(t);
  }

  const autoNames = new Set([...added.values()].filter((t) => t.auto).map((t) => t.name));
  const autoTypeChanges: TypeChange[] = [];
  const gone = new Set<string>();
  for (const e of events) {
    if (
      (e.event === 'vocab-merged' || e.event === 'vocab-renamed') &&
      e.detail?.startsWith('entryTypes ') &&
      e.from
    ) {
      gone.add(e.from);
      if (autoNames.has(e.from) && inWindow(e.ts)) {
        autoTypeChanges.push({
          ts: e.ts,
          name: e.from,
          change: e.event === 'vocab-merged' ? 'merged' : 'renamed',
          to: e.to,
          auto: true,
        });
      }
    }
  }
  for (const name of autoNames) {
    if (!gone.has(name) && !ontology.entryTypes.includes(name)) {
      autoTypeChanges.push({
        ts: added.get(name)!.ts,
        name,
        change: 'removed',
        auto: true,
      });
    }
  }

  const cands = candidatesOf(ontology, 'entryTypes');
  const mergeCandidates: MergeCandidate[] = [];
  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      const d = round(1 - similarity(cands[i], cands[j]));
      if (d < upperBand)
        mergeCandidates.push({ a: cands[i].name, b: cands[j].name, distinctness: d });
    }
  }
  mergeCandidates.sort((x, y) => x.distinctness - y.distinctness);

  return { since: opts.since, newTypes, autoTypeChanges, mergeCandidates, upperBand };
}

export function renderVocabReport(r: VocabReport): string[] {
  const lines = [`Vocabulary report${r.since ? ` since ${r.since}` : ''}`, '', 'New types:'];
  if (r.newTypes.length === 0) lines.push('  (none)');
  for (const t of r.newTypes) {
    lines.push(
      `  ${t.name} origin=${t.origin} score=${t.score ?? 'n/a'} band=${t.band ?? 'n/a'}${t.auto ? ' (automatic)' : ''} at ${t.ts}`,
    );
  }
  lines.push('', 'Automatically created types later merged, renamed or removed:');
  if (r.autoTypeChanges.length === 0) lines.push('  (none)');
  for (const c of r.autoTypeChanges) {
    lines.push(`  ${c.name} ${c.change}${c.to ? ` -> ${c.to}` : ''}`);
  }
  lines.push('', `Merge candidates (distinctness below the upper band ${r.upperBand}):`);
  if (r.mergeCandidates.length === 0) lines.push('  (none)');
  for (const m of r.mergeCandidates) lines.push(`  ${m.a} / ${m.b} distinctness=${m.distinctness}`);
  lines.push('', 'No band moves by itself; the operator moves bands.');
  return lines;
}
