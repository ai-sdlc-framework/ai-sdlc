/**
 * What a decision's evidence ledger records about how it hangs together (AISDLC-1745): the
 * situation, the linked decisions, and for each option what gets built, what it costs to undo and
 * which other decisions it touches. All of it is read from the `decisions.evidence` call; nothing
 * here writes anything.
 */
import { createContext, useContext, useId, useState, type ReactElement } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import type { Loaded } from './use-view.js';
import styles from './DecisionStructure.module.css';

type Evidence = CallResponse<'decisions.evidence'>;
export type Structure = NonNullable<Extract<Evidence, { status: 'ledger' }>['structure']>;
export type StructureOption = Structure['options'][number];
type Effect = NonNullable<StructureOption['effects']>[number];
type Link = Structure['links'][number];

/** How a linked decision is named and opened; the screen that holds the detail provides it. */
export interface DecisionLinks {
  summaryOf: (id: string) => string | null;
  onOpen: (id: string) => void;
}
export const DecisionLinksContext = createContext<DecisionLinks>({
  summaryOf: () => null,
  onOpen: () => undefined,
});

/** An option the operator is trying: nothing is recorded, its effects are only marked. */
export interface Trial {
  optionId: string;
  effects: Effect[];
}

export const NOT_RECORDED = 'not recorded';
export const NO_STRUCTURE = 'No links or option effects recorded';
export const INFERRED = 'inferred, please doubt it';

const UNDO = { easy: 'Easy', hard: 'Hard', person: 'Only you can choose this' } as const;

export function structureOf(ev: Loaded<Evidence>): Structure | null {
  return ev.kind === 'ready' && ev.value.status === 'ledger' ? (ev.value.structure ?? null) : null;
}

/** The decisions the tried options would make fall away or change. Falling away wins. */
export function affectedBy(trials: Record<string, Trial>): {
  moot: Set<string>;
  changes: Set<string>;
} {
  const moot = new Set<string>();
  const changes = new Set<string>();
  for (const [decisionId, trial] of Object.entries(trials))
    for (const e of trial.effects) {
      if (!e.target || e.target === decisionId) continue;
      if (e.kind === 'moot') moot.add(e.target);
      if (e.kind === 'changes') changes.add(e.target);
    }
  for (const id of moot) changes.delete(id);
  return { moot, changes };
}

/** A decision named by its id and, when the list knows it, its summary; a press opens it. */
function DecisionLink({ id }: { id: string }) {
  const { summaryOf, onOpen } = useContext(DecisionLinksContext);
  const summary = summaryOf(id);
  return (
    <button type="button" className={styles.link} onClick={() => onOpen(id)}>
      <span className={styles.mono}>{id}</span>
      {summary && ` ${summary}`}
    </button>
  );
}

function Doubt({ basis }: { basis: 'quoted' | 'inferred' }) {
  return basis === 'inferred' ? <span className={styles.inferred}>{INFERRED}</span> : null;
}

/** The sentence of the draft a line comes from, closed until asked for. */
function Source({ quote }: { quote: string | undefined }) {
  return (
    <details className={styles.source}>
      <summary>Source</summary>
      {quote ? <q>{quote}</q> : NOT_RECORDED}
    </details>
  );
}

const none = <span className={styles.none}>{NOT_RECORDED}</span>;

const EFFECT_ROWS = [
  { kind: 'moot', label: 'Falls away' },
  { kind: 'changes', label: 'Changes' },
  { kind: 'opens', label: 'Opens' },
] as const;

function EffectLine({ effect }: { effect: Effect }) {
  return (
    <div className={styles.line}>
      <div>
        {effect.target && (
          <>
            <DecisionLink id={effect.target} />{' '}
          </>
        )}
        {effect.text ?? NOT_RECORDED} <Doubt basis={effect.basis} />
      </div>
      <Source quote={effect.quote} />
    </div>
  );
}

function Facts({ option }: { option: StructureOption | undefined }) {
  const { builds, undo } = option ?? {};
  return (
    <dl className={styles.facts}>
      {EFFECT_ROWS.map(({ kind, label }) => {
        const effects = option?.effects?.filter((e) => e.kind === kind) ?? [];
        return (
          <div key={kind} className={styles.fact} data-fact={kind}>
            <dt>{label}</dt>
            <dd>
              {effects.length ? effects.map((e, i) => <EffectLine key={i} effect={e} />) : none}
            </dd>
          </div>
        );
      })}
      <div className={styles.fact} data-fact="builds">
        <dt>Gets built</dt>
        <dd>
          {builds ? (
            <>
              <div>{builds.text ?? none}</div>
              <Source quote={builds.quote} />
            </>
          ) : (
            none
          )}
        </dd>
      </div>
      <div className={styles.fact} data-fact="undo">
        <dt>To undo</dt>
        <dd>
          {undo ? (
            <>
              <div>
                <strong>{undo.level ? `${UNDO[undo.level]}.` : `Cost ${NOT_RECORDED}.`}</strong>{' '}
                {undo.text ?? none}
              </div>
              <Source quote={undo.quote} />
            </>
          ) : (
            none
          )}
        </dd>
      </div>
    </dl>
  );
}

/** The part of an option card that opens to what the option does. */
export function OptionPreview({
  optionId,
  option,
}: {
  optionId: string;
  option: StructureOption | undefined;
}) {
  const [open, setOpen] = useState(false);
  const region = useId();
  return (
    <div className={styles.preview}>
      <button
        type="button"
        className={styles.disclose}
        aria-expanded={open}
        aria-controls={open ? region : undefined}
        aria-label={`${open ? 'Hide' : 'Show'} what ${optionId} does`}
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden="true">{open ? '\u25be' : '\u25b8'}</span> {open ? 'Hide' : 'Show'} what
        this does
      </button>
      {open && (
        <div id={region} role="group" aria-label={`What ${optionId} does`}>
          <Facts option={option} />
        </div>
      )}
    </div>
  );
}

export function Situation({ id, text }: { id: string; text: string | undefined }): ReactElement {
  return (
    <section aria-label={`Situation of ${id}`}>
      <h3>What this looks like</h3>
      <p className={styles.situation}>{text ?? NOT_RECORDED}</p>
    </section>
  );
}

const GROUPS: { type: Link['type']; label: string }[] = [
  { type: 'settles', label: 'Settles' },
  { type: 'shapes', label: 'Shapes' },
  { type: 'relates', label: 'Relates' },
  { type: 'rests-on', label: 'Rests on' },
];

export function Links({ id, links }: { id: string; links: Link[] }) {
  return (
    <section aria-label={`Links of ${id}`}>
      <h3>How it connects</h3>
      {links.length === 0 && <p className={styles.none}>No links recorded.</p>}
      {GROUPS.map(({ type, label }) => {
        const group = links.filter((l) => l.type === type);
        if (group.length === 0) return null;
        return (
          <div key={type}>
            <h4>{label}</h4>
            <ul className={styles.links} aria-label={`${label} links of ${id}`}>
              {group.map((l, i) => (
                <li key={i}>
                  <DecisionLink id={l.to} /> <Doubt basis={l.basis} />
                  {l.note && <div>{l.note}</div>}
                  <Source quote={l.quote} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
