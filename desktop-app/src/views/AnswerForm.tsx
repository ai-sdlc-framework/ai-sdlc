import { useContext, useState } from 'react';
import { Button, EmptyState, ErrorState, Notice, TextField } from '../design/index.js';
import { now } from '../clock.js';
import { WaitingContext } from '../nav.js';
import { ariaKeys, bindingById, keyLabel } from '../keys/bindings.js';
import { useLoaded, type Loaded, type ViewProps } from './use-view.js';
import { SomethingElse, type ProposalStatus } from './SomethingElse.js';
import { submitOnCmdEnter } from './submit-keys.js';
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

/**
 * The answer form of one decision. Each option is a card with its own button: "Accept" on the
 * recommended one, which is first, marked and carries the reason of the recommendation, and
 * "Choose" on the others. Another pick asks for one line first. The last card takes an answer in
 * the operator's own words. When the evidence ledger did not pass, no option is promoted and every
 * button that answers is disabled.
 */
export function AnswerForm(
  props: ViewProps & {
    id: string;
    options: AnswerOption[];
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
    answered: { optionId: string; at: string | null } | null;
  },
) {
  const { api, project, id, options, evidence } = props;
  const meta = useLoaded(() => api.call('meta', {}, project), [api, project]);
  const operator = meta.kind === 'ready' ? (meta.value.operator ?? null) : null;
  const [asking, setAsking] = useState<string | null>(null);
  const [line, setLine] = useState('');
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [done, setDone] = useState<{ optionId: string; at: string } | null>(null);

  const waiting = useContext(WaitingContext);
  const answered = done ?? (props.answered ? props.answered : null);
  if (answered) {
    const others = waiting.ids.filter((w) => w !== id).length;
    const key = bindingById('next-waiting');
    return (
      <div>
        <p role="status" data-testid={`answered-${id}`}>
          Answered {answered.optionId}
          {answered.at ? ` at ${answered.at}` : ''}.
          {done ? ' The answer is in the catalog; the task it unblocks returns to the queue.' : ''}
        </p>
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
  if (options.length === 0) return <EmptyState>The decision has no options.</EmptyState>;

  const ledgerBlock = evidenceBlock(evidence, props.research);
  const whoBlock =
    ledgerBlock === null && meta.kind !== 'loading' && operator === null
      ? 'The service did not say who you are, so an answer cannot be recorded.'
      : null;
  const blocked = ledgerBlock ?? whoBlock;
  const disabled = blocked !== null || pending;
  // No option is promoted while the ledger has not passed.
  const recommendedId = ledgerBlock === null ? props.recommendedId : undefined;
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
      setAsking(null);
      setLine('');
      answeredWith(optionId);
    } else {
      setRefusal(r.reason);
    }
  }

  const answeredWith = (optionId: string) => setDone({ optionId, at: now().toISOString() });
  const submitKey = bindingById('submit');

  /** Accept: the recommended option with the recommendation's reason, when the record has one. */
  function accept() {
    if (!recommendedId) return;
    if (reason) void send(recommendedId, `Accepted the recommendation: ${reason}`);
    else {
      setRefusal(null);
      setAsking(recommendedId);
    }
  }

  function choose(optionId: string) {
    if (optionId === recommendedId) return accept();
    setRefusal(null);
    setAsking(optionId);
  }

  const question = (optionId: string) =>
    optionId === recommendedId
      ? `Why accept ${optionId}?`
      : recommendedId
        ? `${optionId} goes against the recommendation. Why?`
        : `Why ${optionId}?`;

  const askForm = (optionId: string) => (
    <form
      className={styles.body}
      onKeyDown={submitOnCmdEnter}
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled && line.trim() !== '') void send(optionId, line.trim());
      }}
    >
      <label className={styles.field}>
        <span>{question(optionId)}</span>
        <TextField
          className={styles.rationale}
          aria-label={question(optionId)}
          placeholder="One line. Recorded with your answer."
          autoComplete="off"
          value={line}
          maxLength={4000}
          onChange={(e) => setLine(e.target.value)}
          autoFocus
        />
      </label>
      <div className={styles.actions}>
        <Button
          variant="ghost"
          onClick={() => {
            setAsking(null);
            setLine('');
          }}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          type="submit"
          aria-keyshortcuts={ariaKeys(submitKey)}
          disabled={disabled || line.trim() === ''}
        >
          Answer {optionId} <kbd>{keyLabel(submitKey)}</kbd>
        </Button>
      </div>
    </form>
  );

  return (
    <section className={styles.form} aria-label={`Answer ${id}`}>
      <div
        role="group"
        className={styles.choices}
        aria-label={`Choices of ${id}`}
        aria-disabled={blocked !== null || undefined}
      >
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
                  <Button
                    variant={recommended ? 'primary' : 'secondary'}
                    aria-label={`${recommended ? 'Accept' : 'Choose'} ${o.id}`}
                    disabled={disabled}
                    onClick={() => choose(o.id)}
                  >
                    {recommended ? 'Accept' : 'Choose'}
                  </Button>
                </div>
                {asking === o.id && askForm(o.id)}
              </li>
            );
          })}
        </ul>
        <SomethingElse
          api={api}
          project={project}
          id={id}
          options={options}
          proposal={props.proposal}
          blocked={blocked !== null}
          onChanged={props.onProposalChanged}
          onAnswered={answeredWith}
        />
      </div>
      {blocked && <Notice role="status">{blocked}</Notice>}
      {refusal && <ErrorState>{refusal}</ErrorState>}
    </section>
  );
}
