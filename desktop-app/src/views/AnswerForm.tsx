import { useContext, useState } from 'react';
import { Button, EmptyState, ErrorState, Notice, TextField } from '../design/index.js';
import { now } from '../clock.js';
import { WaitingContext } from '../nav.js';
import { ariaKeys, bindingById, keyLabel } from '../keys/bindings.js';
import { useLoaded, type Loaded, type ViewProps } from './use-view.js';
import { SomethingElse, type ProposalStatus } from './SomethingElse.js';
import { OptionPreview, structureOf, type Structure, type Trial } from './DecisionStructure.js';
import { callWrite } from './write.js';
import type { CallResponse } from '@ai-sdlc/control-contract';
import styles from './AnswerForm.module.css';

type Evidence = Loaded<CallResponse<'decisions.evidence'>>;
export type Research = Loaded<CallResponse<'decisions.researchStatus'>>;

export interface AnswerOption {
  id: string;
  description: string;
}

const AFTER_PASS = 'You can answer once the research ledger passes.';
const NOTE_LABEL = 'Add a note (optional)';
const NO_REASON = 'No reason given.';

/**
 * Why no option may be chosen yet, or null when the evidence ledger passed and no research is
 * outstanding (AISDLC-1662). A research state that cannot be read leaves the ledger to decide.
 */
export function evidenceBlock(ev: Evidence, research?: Research): string | null {
  if (ev.kind === 'loading' || research?.kind === 'loading') return 'Checking the evidence.';
  const state = research?.kind === 'ready' ? research.value.state : null;
  if (state === 'requested' || state === 'running') return AFTER_PASS;
  if (state === 'failed') return 'You can answer once research writes a ledger that passes.';
  if (ev.kind === 'failed') return `Could not read the evidence: ${ev.message}`;
  const v = ev.value;
  if (v.status === 'no-ledger') return AFTER_PASS;
  if (v.status === 'ledger' && v.ok) return null;
  return 'You can answer once a ledger passes.';
}

/** The options of an answered decision, the chosen one marked. */
function ChosenOptions({
  id,
  options,
  chosen,
  structure,
}: {
  id: string;
  options: AnswerOption[];
  chosen: string;
  structure: Structure | null;
}) {
  return (
    <ul className={styles.options} aria-label={`What ${id} offered`}>
      {options.map((o) => (
        <li key={o.id} className={styles.choice} data-recommended={o.id === chosen}>
          <div className={styles.head}>
            <div className={styles.text}>
              <span className={styles.name}>
                <span className={styles.id}>{o.id}</span>
                {o.id === chosen && <span className={styles.star}>Chosen</span>}
              </span>
              <span className={styles.description}>{o.description}</span>
            </div>
          </div>
          {structure && (
            <OptionPreview optionId={o.id} option={structure.options.find((s) => s.id === o.id)} />
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The answer form of one decision. Each option is a card with its own button: "Accept" on the
 * recommended one, which is first, marked and carries the reason of the recommendation, and
 * "Choose" on the others. One click sends the answer; a note typed beforehand is recorded as the
 * rationale (AISDLC-1733). With a `structure` block each card opens to what the option does, and
 * "Try" marks in the list what it would touch without recording anything (AISDLC-1745). The last card takes an answer in the operator's own words. When the evidence ledger did not pass, no option is promoted and every
 * button that answers is disabled.
 */
export function AnswerForm(
  props: ViewProps & {
    id: string;
    options: AnswerOption[];
    /** The record has no options yet; only the free-text answer is offered (AISDLC-1765). */
    needsResearch?: boolean;
    recommendedId: string | undefined;
    /** The reason the decision record carries for its recommendation, when it has one. */
    recommendationReason: string | null;
    evidence: Evidence;
    /** The research state; a run that is requested, running or failed closes the answer. */
    research: Research;
    /** The operator's free-text answer and what the planner proposed for it. */
    proposal: ProposalStatus;
    onProposalChanged: () => void;
    /** The answer the record already holds. */
    answered: { optionId: string; at: string | null; by: string | null } | null;
    /** The option of this decision being tried, and the change of it (null ends the try). */
    tried: string | null;
    onTry: (trial: Trial | null) => void;
  },
) {
  const { api, project, id, options, evidence } = props;
  const meta = useLoaded(() => api.call('meta', {}, project), [api, project]);
  const operator = meta.kind === 'ready' ? (meta.value.operator ?? null) : null;
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [done, setDone] = useState<{ optionId: string; at: string } | null>(null);

  const waiting = useContext(WaitingContext);
  const answered = done ? { ...done, by: null } : props.answered;
  const structure = structureOf(evidence);
  if (answered) {
    const others = waiting.ids.filter((w) => w !== id).length;
    const key = bindingById('next-waiting');
    return (
      <div>
        <p role="status" data-testid={`answered-${id}`}>
          Answered {answered.optionId}
          {answered.by ? ` by ${answered.by}` : ''}
          {answered.at ? ` at ${answered.at}` : ''}.
          {done ? ' The answer is in the catalog; the task it unblocks returns to the queue.' : ''}
        </p>
        {!done && (
          <ChosenOptions
            id={id}
            options={options}
            chosen={answered.optionId}
            structure={structure}
          />
        )}
        {done &&
          (others > 0 ? (
            <Button variant="primary" aria-keyshortcuts={ariaKeys(key)} onClick={waiting.next}>
              Next waiting item <kbd>{keyLabel(key)}</kbd>
            </Button>
          ) : (
            <p>Nothing else is waiting.</p>
          ))}
      </div>
    );
  }
  if (options.length === 0 && !props.needsResearch)
    return <EmptyState>The decision has no options.</EmptyState>;

  const ledgerBlock = evidenceBlock(evidence, props.research);
  const whoBlock =
    ledgerBlock === null && meta.kind !== 'loading' && operator === null
      ? 'The service did not say who you are, so an answer cannot be recorded.'
      : null;
  const blocked = ledgerBlock ?? whoBlock;
  const disabled = blocked !== null || pending;
  // The recommendation is marked unless a ledger failed or research is outstanding; a record
  // with no ledger still shows what was recommended when it was filed.
  const unresearched =
    evidence.kind === 'ready' &&
    evidence.value.status === 'no-ledger' &&
    ledgerBlock === AFTER_PASS &&
    (props.research.kind !== 'ready' || props.research.value.state === 'none');
  const recommendedId = ledgerBlock === null || unresearched ? props.recommendedId : undefined;
  const reason = recommendedId ? props.recommendationReason : null;
  const ordered = recommendedId
    ? [
        ...options.filter((o) => o.id === recommendedId),
        ...options.filter((o) => o.id !== recommendedId),
      ]
    : options;

  async function send(optionId: string, rationale: string) {
    if (operator === null) return;
    setPending(true);
    setRefusal(null);
    const r = await callWrite(
      api,
      'decisions.answer',
      { decisionId: id, optionId, rationale, by: operator },
      project,
    );
    setPending(false);
    if (r.ok) {
      answeredWith(optionId);
    } else {
      setRefusal(r.reason);
    }
  }

  const answeredWith = (optionId: string) => setDone({ optionId, at: now().toISOString() });

  /**
   * The note, when one was typed. Without it, accepting the recommendation records the
   * recommendation's reason when the record has one, and any other pick says no reason was given.
   */
  function choose(optionId: string) {
    const fallback =
      optionId === recommendedId && reason ? `Accepted the recommendation: ${reason}` : NO_REASON;
    void send(optionId, note.trim() || fallback);
  }

  return (
    <section className={styles.form} aria-label={`Answer ${id}`}>
      <div
        role="group"
        className={styles.choices}
        aria-label={`Choices of ${id}`}
        aria-disabled={blocked !== null || undefined}
      >
        {props.needsResearch && (
          <p className={styles.description}>
            Needs research: there are no options to choose from yet. Request research above, or
            answer in your own words below.
          </p>
        )}
        <ul className={styles.options} aria-label={`Options of ${id}`}>
          {ordered.map((o) => {
            const recommended = o.id === recommendedId;
            return (
              <li
                key={o.id}
                className={styles.choice}
                data-recommended={recommended}
                data-option={o.id}
              >
                <div className={styles.head}>
                  <div className={styles.text}>
                    <span className={styles.name}>
                      <span className={styles.id}>{o.id}</span>
                      {recommended && <span className={styles.star}>★ Recommended</span>}
                    </span>
                    <span className={styles.description}>{o.description}</span>
                    {recommended && reason && <span className={styles.reason}>{reason}</span>}
                  </div>
                  {structure && (
                    <Button
                      variant="secondary"
                      aria-label={`Try ${o.id}`}
                      aria-pressed={props.tried === o.id}
                      onClick={() =>
                        props.onTry(
                          props.tried === o.id
                            ? null
                            : {
                                optionId: o.id,
                                effects:
                                  structure.options.find((s) => s.id === o.id)?.effects ?? [],
                              },
                        )
                      }
                    >
                      {props.tried === o.id ? 'Stop trying' : 'Try'}
                    </Button>
                  )}
                  <Button
                    variant={recommended ? 'primary' : 'secondary'}
                    aria-label={`${recommended ? 'Accept' : 'Choose'} ${o.id}`}
                    disabled={disabled}
                    onClick={() => choose(o.id)}
                  >
                    {recommended ? 'Accept' : 'Choose'}
                  </Button>
                </div>
                {structure && (
                  <OptionPreview
                    optionId={o.id}
                    option={structure.options.find((s) => s.id === o.id)}
                  />
                )}
              </li>
            );
          })}
        </ul>
        <label className={styles.field}>
          <span>{NOTE_LABEL}</span>
          <TextField
            className={styles.rationale}
            aria-label={NOTE_LABEL}
            autoComplete="off"
            value={note}
            maxLength={4000}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <SomethingElse
          api={api}
          project={project}
          id={id}
          options={options}
          proposal={props.proposal}
          blocked={blocked !== null}
          // Words may always be sent for a record that has no options; confirming still waits.
          sendBlocked={props.needsResearch ? false : blocked !== null}
          onChanged={props.onProposalChanged}
          onAnswered={answeredWith}
        />
      </div>
      {blocked && <Notice role="status">{blocked}</Notice>}
      {refusal && <ErrorState>{refusal}</ErrorState>}
    </section>
  );
}
