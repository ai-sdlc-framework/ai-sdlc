/**
 * A decision map shaped like the mockup's data (AISDLC-1746): 14 open decisions and 10 settled
 * ones, with quoted and inferred links.
 */

/** Open decisions, in the best order to answer: id, summary, settles, affects. */
const OPEN: [string, string, number, number][] = [
  ['DEC-0615', 'Limit how many agents work at once?', 2, 2],
  ['DEC-0623', 'Where does the claim contract live?', 0, 5],
  ['DEC-0624', 'Do workers ask for work, or get told?', 0, 2],
  ['DEC-0625', 'Where does the quota figure come from?', 0, 1],
  ['DEC-0626', 'Which machine gets which task?', 0, 1],
  ['DEC-0629', 'When a worker dies, who retries?', 0, 1],
  ['DEC-0581', 'Spend API money when quota runs out?', 0, 0],
  ['DEC-0616', 'How do you get past that limit?', 0, 0],
  ['DEC-0617', 'Add a setting to pick a protection method?', 0, 0],
  ['DEC-0618', 'Who owns pushes from several machines?', 0, 0],
  ['DEC-0627', 'Is load measured by a separate program?', 0, 0],
  ['DEC-0628', "How is one customer's work kept apart?", 0, 0],
  ['DEC-0630', 'Where do you watch work in progress?', 0, 0],
  ['DEC-0631', 'Does the local board stay?', 0, 0],
];

/** Settled decisions an open one rests on. */
const SETTLED: [string, string][] = [
  ['DEC-0487', 'What makes a feature enterprise'],
  ['DEC-0497', 'Tracker adapters are open source'],
  ['DEC-0496', 'The board has a narrow tracker contract'],
  ['DEC-0483', 'Terminal screen and web dashboard go'],
  ['DEC-0488', 'The desktop app is open source'],
  ['DEC-0392', 'A dead worker is seen by events'],
  ['DEC-0152', 'Mechanical stops start afresh'],
  ['DEC-0389', 'Packing stays on one machine'],
  ['DEC-0037', 'Enterprise pilots use their own key'],
  ['DEC-0423', "Product's conditions on RFC-0060"],
];

/** Links as the map draws them: from, to, type, and whether it was inferred. */
const LINKS: [string, string, 'settles' | 'shapes' | 'relates' | 'rests-on', boolean?][] = [
  ['DEC-0615', 'DEC-0616', 'settles'],
  ['DEC-0615', 'DEC-0617', 'settles', true],
  ['DEC-0618', 'DEC-0623', 'relates'],
  ['DEC-0618', 'DEC-0624', 'relates'],
  ['DEC-0618', 'DEC-0629', 'relates'],
  ['DEC-0626', 'DEC-0627', 'shapes'],
  ['DEC-0629', 'DEC-0631', 'shapes'],
  ['DEC-0623', 'DEC-0624', 'shapes', true],
  ['DEC-0623', 'DEC-0629', 'shapes', true],
  ['DEC-0624', 'DEC-0626', 'shapes', true],
  ['DEC-0625', 'DEC-0581', 'shapes', true],
  ['DEC-0487', 'DEC-0624', 'rests-on'],
  ['DEC-0487', 'DEC-0626', 'rests-on'],
  ['DEC-0487', 'DEC-0628', 'rests-on'],
  ['DEC-0487', 'DEC-0629', 'rests-on'],
  ['DEC-0487', 'DEC-0630', 'rests-on'],
  ['DEC-0496', 'DEC-0623', 'rests-on'],
  ['DEC-0497', 'DEC-0623', 'rests-on'],
  ['DEC-0483', 'DEC-0623', 'rests-on'],
  ['DEC-0483', 'DEC-0630', 'rests-on'],
  ['DEC-0488', 'DEC-0630', 'rests-on'],
  ['DEC-0392', 'DEC-0627', 'rests-on'],
  ['DEC-0392', 'DEC-0629', 'rests-on'],
  ['DEC-0152', 'DEC-0629', 'rests-on'],
  ['DEC-0389', 'DEC-0618', 'rests-on'],
  ['DEC-0389', 'DEC-0626', 'rests-on'],
  ['DEC-0037', 'DEC-0581', 'rests-on'],
  ['DEC-0423', 'DEC-0626', 'rests-on'],
  ['DEC-0423', 'DEC-0581', 'rests-on'],
  ['DEC-0423', 'DEC-0631', 'rests-on'],
  ['DEC-0423', 'DEC-0623', 'rests-on'],
];

/** Settled decisions nothing open rests on that have a link; only "Everything" draws them. */
const PAST: [string, string][] = [
  ['DEC-0264', 'Which branches may take a force push'],
  ['DEC-0266', 'When a duplicate PR may be closed'],
  ['DEC-0282', 'Pre-push runs the coverage gate early'],
];

const PAST_LINKS: [string, string, 'settles' | 'shapes' | 'relates' | 'rests-on'][] = [
  ['DEC-0264', 'DEC-0266', 'shapes'],
  ['DEC-0282', 'DEC-0423', 'relates'],
  ['DEC-0487', 'DEC-0488', 'rests-on'],
  ['DEC-0496', 'DEC-0497', 'shapes'],
  ['DEC-0483', 'DEC-0488', 'relates'],
];

const past = (id: string, summary: string) => ({
  id,
  summary,
  open: false,
  needsPerson: false,
  hasBlock: false,
  settles: 0,
  affects: 0,
  options: [],
});

const moot = (target: string, basis: 'quoted' | 'inferred') => ({ kind: 'moot', target, basis });

export const SAMPLE_OPEN_DECISIONS = OPEN.map(([id, summary]) => [id, summary] as const);
export const SAMPLE_SETTLED_DECISIONS = [...SETTLED, ...PAST];

export const sampleDecisionGraph = {
  nodes: [
    ...OPEN.map(([id, summary, settles, affects]) => ({
      id,
      summary,
      open: true,
      needsPerson: id === 'DEC-0581',
      hasBlock: true,
      settles,
      affects,
      options:
        id === 'DEC-0615'
          ? [{ id: 'opt-a', effects: [moot('DEC-0616', 'quoted'), moot('DEC-0617', 'inferred')] }]
          : [],
    })),
    ...SETTLED.map(([id, summary]) => past(id, summary)),
  ],
  links: LINKS.map(([from, to, type, inferred]) => ({
    from,
    to,
    type,
    basis: inferred ? 'inferred' : 'quoted',
  })),
  order: OPEN.map(([id]) => id),
  withoutBlock: 0,
  missingLinks: 0,
  settled: {
    nodes: PAST.map(([id, summary]) => past(id, summary)),
    links: PAST_LINKS.map(([from, to, type]) => ({ from, to, type, basis: 'quoted' })),
  },
};
