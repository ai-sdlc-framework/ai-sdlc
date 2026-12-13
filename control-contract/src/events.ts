import { z } from 'zod';

/** What a change event can name: the three places the service watches. */
export const EVENT_SOURCES = ['board', 'decisions', 'orchestrator'] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

/**
 * An event says that something changed, never what. It names the project and the source, and
 * carries a sequence number that rises by one per project; the client re-reads through the calls.
 * The schema is strict and has no free-text field, so a pane's text or a record's content cannot
 * travel in an event.
 */
export const changeEvent = z.strictObject({
  type: z.literal('changed'),
  project: z.string().min(1).max(256),
  seq: z.number().int().positive(),
  source: z.enum(EVENT_SOURCES),
});

/** Every event the service sends. */
export const controlEvent = z.discriminatedUnion('type', [changeEvent]);

export type ControlEvent = z.infer<typeof controlEvent>;
