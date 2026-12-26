import { useState } from 'react';
import { Button, ErrorState, LoadingState, TextArea } from '../design/index.js';
import { ariaKeys, bindingById, keyLabel } from '../keys/bindings.js';
import type { Loaded, ViewProps } from './use-view.js';
import { callWrite } from './write.js';
import { NOTICE_TEXT, type PlannerNotice } from './planner-notice.js';
import { submitOnCmdEnter } from './submit-keys.js';
import type { CallResponse } from '@ai-sdlc/control-contract';
import type { AnswerOption } from './AnswerForm.js';
import styles from './AnswerForm.module.css';

export type ProposalStatus = Loaded<CallResponse<'decisions.proposalStatus'>>;

const PLACEHOLDER =
  'Answer in your own words: a mix of options, a condition, a question, or something none of ' +
  'them cover. An agent reads it and proposes an answer for you to confirm.';

/**
 * The "something else" card (AISDLC-1663). The operator writes an answer in their own words; the
 * planner replies with an existing option or a new one; nothing is recorded until the operator
 * confirms it. The app starts no agent.
 */
export function SomethingElse({
  api,
  project,
  id,
  options,
  proposal,
  blocked,
  sendBlocked,
  onChanged,
  onAnswered,
}: ViewProps & {
  id: string;
  options: AnswerOption[];
  proposal: ProposalStatus;
  /** True while no answer may be given. */
  blocked: boolean;
  /** True while no words may be sent to the planner. */
  sendBlocked: boolean;
  /** The request was written or removed; the state is read again. */
  onChanged: () => void;
  onAnswered: (optionId: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [notice, setNotice] = useState<PlannerNotice | null>(null);

  const state = proposal.kind === 'ready' ? proposal.value : null;
  const failed = state?.state === 'failed' ? state : null;
  const text = draft ?? failed?.text ?? '';
  const submitKey = bindingById('submit');

  async function send() {
    if (text.trim() === '') return;
    setPending(true);
    setRefusal(null);
    const r = await callWrite(
      api,
      'decisions.requestProposal',
      { decisionId: id, text: text.trim() },
      project,
    );
    setPending(false);
    if (!r.ok) return setRefusal(r.reason);
    const { plannerNotice: outcome, requestedAt } = r.value;
    setNotice(outcome ? { requestedAt, outcome } : null);
    onChanged();
  }

  async function confirm(requestedAt: string) {
    setPending(true);
    setRefusal(null);
    const r = await callWrite(
      api,
      'decisions.acceptProposal',
      { decisionId: id, requestedAt },
      project,
    );
    setPending(false);
    if (r.ok) onAnswered(r.value.chosenOptionId);
    else setRefusal(r.reason);
  }

  /** "That's not what I meant": the proposal is dropped and the words come back to be edited. */
  async function reject(requestedAt: string, words: string) {
    setPending(true);
    setRefusal(null);
    const r = await callWrite(
      api,
      'decisions.discardProposal',
      { decisionId: id, requestedAt },
      project,
    );
    setPending(false);
    if (!r.ok) setRefusal(r.reason);
    else setDraft(words);
    onChanged();
  }

  const said = (words: string) => <p className={styles.you}>{words}</p>;

  let body;
  if (state?.state === 'requested') {
    const outcome = notice?.requestedAt === state.requestedAt ? notice.outcome : null;
    body = (
      <>
        {said(state.text)}
        <LoadingState elapsed={false}>
          <span>The planner is reading your reply against {id} and its research.</span>
        </LoadingState>
        {outcome && outcome !== 'queued' && <p role="status">{NOTICE_TEXT[outcome]}</p>}
      </>
    );
  } else if (state?.state === 'proposed') {
    const p = state.proposal;
    body = (
      <>
        {said(state.text)}
        <div className={styles.agent}>
          <div className={styles.agentName}>Planner</div>
          {p.kind === 'option' ? (
            <>
              <p>
                I read this as <strong className={styles.id}>{p.optionId}</strong>:{' '}
                {options.find((o) => o.id === p.optionId)?.description}
                {p.condition ? `, with one condition: ${p.condition}` : ''}.
              </p>
              <p className={styles.reason}>Recorded reason: your words above.</p>
            </>
          ) : (
            <>
              <p>
                This doesn't match any of the options. I read it as a new option:{' '}
                <strong>{p.description}</strong>
              </p>
              <p className={styles.reason}>
                Answering with it adds the option to {id} and records your words as the reason.
              </p>
            </>
          )}
          <div className={styles.actions}>
            <Button disabled={pending} onClick={() => void reject(state.requestedAt, state.text)}>
              That's not what I meant
            </Button>
            <Button
              variant="primary"
              disabled={blocked || pending}
              onClick={() => void confirm(state.requestedAt)}
            >
              {p.kind === 'option' ? `Answer ${p.optionId}` : 'Add the option and answer'}
            </Button>
          </div>
        </div>
      </>
    );
  } else {
    body = (
      <>
        {proposal.kind === 'failed' && (
          <ErrorState>Could not read your earlier reply: {proposal.message}</ErrorState>
        )}
        {failed && (
          <>
            {said(failed.text)}
            <ErrorState>The planner could not propose an answer: {failed.reason}</ErrorState>
          </>
        )}
        <form
          className={styles.field}
          onKeyDown={submitOnCmdEnter}
          onSubmit={(e) => {
            e.preventDefault();
            if (!sendBlocked && !pending) void send();
          }}
        >
          <TextArea
            className={styles.textarea}
            aria-label={`Your own answer to ${id}`}
            placeholder={PLACEHOLDER}
            rows={3}
            maxLength={4000}
            value={text}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className={styles.actions}>
            <span className={styles.note}>
              Nothing is recorded until you confirm what it proposes.
            </span>
            <Button
              type="submit"
              aria-keyshortcuts={ariaKeys(submitKey)}
              disabled={sendBlocked || pending || text.trim() === ''}
            >
              Send <kbd>{keyLabel(submitKey)}</kbd>
            </Button>
          </div>
        </form>
      </>
    );
  }

  return (
    <section className={`${styles.choice} ${styles.free}`} aria-label={`Something else for ${id}`}>
      <div className={styles.head}>
        <div className={styles.text}>
          <span className={styles.id}>something else</span>
          <span className={styles.description}>Talk it through</span>
        </div>
      </div>
      <div className={styles.body}>
        {body}
        {refusal && <ErrorState>{refusal}</ErrorState>}
      </div>
    </section>
  );
}
