/**
 * Knowledge log (RFC-0053 OQ-3): append-only JSONL of promotion, supersession,
 * refutation and re-observation events, kept next to the tracked root.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { now } from '../clock.js';

export const KNOWLEDGE_LOG_FILE = 'knowledge-log.jsonl';

/** Sibling of the tracked root, so entry scans never see it. */
export function knowledgeLogPath(trackedRootAbs: string): string {
  return join(dirname(trackedRootAbs), KNOWLEDGE_LOG_FILE);
}

export type KnowledgeEventKind =
  | 'promoted'
  | 'superseded'
  | 'refuted'
  | 'reobserved'
  | 'confirmed'
  | 'corrected'
  | 'created'
  | 'reingested'
  | 'excised'
  | 'vocab-added'
  | 'alias-added'
  | 'repointed'
  | 'vocab-renamed'
  | 'vocab-merged'
  | 'proposed'
  | 'proposal-accepted'
  | 'proposal-rejected';

export interface KnowledgeEvent {
  ts: string;
  event: KnowledgeEventKind;
  id: string;
  from?: string;
  to?: string;
  proof?: string;
  /** Role: 'agent' or 'human'. Authority rules read this. */
  by?: string;
  /**
   * Who acted (AISDLC-1420): `human:<email>`, `agent:<session>`, `agent:task:<id>`
   * or `agent:unknown`. Audit only. Absent on lines written before AISDLC-1420.
   */
  principal?: string;
  detail?: string;
}

/** Every event the framework writes names a role and a principal. */
export function appendKnowledgeEvent(
  trackedRootAbs: string,
  e: Omit<KnowledgeEvent, 'ts' | 'by' | 'principal'> & { by: string; principal: string },
): KnowledgeEvent {
  const full: KnowledgeEvent = { ts: now().toISOString(), ...e };
  const file = knowledgeLogPath(trackedRootAbs);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(full)}\n`);
  return full;
}

export function readKnowledgeLog(trackedRootAbs: string): KnowledgeEvent[] {
  const file = knowledgeLogPath(trackedRootAbs);
  if (!existsSync(file)) return [];
  const out: KnowledgeEvent[] = [];
  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as KnowledgeEvent);
    } catch {
      // skip malformed line
    }
  }
  return out;
}

/** One line per promotion with its proof, for `cli-context audit`. */
export function auditLines(events: KnowledgeEvent[]): string[] {
  return events
    .filter((e) => e.event === 'promoted')
    .map(
      (e) =>
        `${e.ts} ${e.id} ${e.from ?? '?'} -> ${e.to ?? '?'} proof=${e.proof ?? '(none)'} by=${e.by ?? '?'} principal=${e.principal ?? '?'}`,
    );
}
