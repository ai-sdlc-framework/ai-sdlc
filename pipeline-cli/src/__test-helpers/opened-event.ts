import type { DecisionOpenedEvent } from '../decisions/decision-record.js';
import {
  makeDecisionOpenedEvent,
  type OpenDecisionCommon,
  type OpenDecisionInput,
} from '../decisions/event-log.js';

export type LegacyOpenedInput = OpenDecisionCommon & {
  source: DecisionOpenedEvent['source'];
  recommendedOptionId?: string;
  recommendationReason?: string;
};

/**
 * A `decision-opened` event shaped like the records written before AISDLC-1765: it carries only
 * the recommendation fields the caller gives. Fixtures use it; production code cannot.
 */
export function legacyOpenedEvent(input: LegacyOpenedInput): DecisionOpenedEvent {
  const event = makeDecisionOpenedEvent({
    ...input,
    options: [{ id: 'fixture', description: 'fixture' }, ...input.options],
    recommendedOptionId: 'fixture',
    recommendationReason: 'fixture',
  } as OpenDecisionInput);
  event.options = input.options;
  delete event.recommendedOptionId;
  delete event.recommendationReason;
  if (input.recommendedOptionId !== undefined) {
    event.recommendedOptionId = input.recommendedOptionId;
  }
  if (input.recommendationReason !== undefined) {
    event.recommendationReason = input.recommendationReason;
  }
  return event;
}
