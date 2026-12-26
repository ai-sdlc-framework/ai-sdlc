import { describe, expect, it } from 'vitest';
import { boundStructure, MAX_STRUCTURE_ITEMS, MAX_STRUCTURE_TEXT } from './structure-view.js';

const link = { to: 'DEC-0002', type: 'settles', basis: 'quoted', quote: 'q' };

describe('boundStructure', () => {
  it('serves nothing for a ledger without a block object', () => {
    for (const raw of [undefined, null, 'x', []]) expect(boundStructure(raw)).toBeUndefined();
  });

  it('keeps a well-formed block', () => {
    const block = {
      situation: 's',
      links: [{ ...link, note: 'n' }],
      options: [
        {
          id: 'opt-a',
          builds: { text: 'b', quote: 'q' },
          undo: { level: 'easy', text: 'u', quote: 'q' },
          effects: [
            { kind: 'moot', target: 'DEC-0002', text: 't', basis: 'quoted', quote: 'q' },
            { kind: 'opens', text: 't', basis: 'inferred', quote: 'q' },
          ],
        },
      ],
    };
    expect(boundStructure(block)).toEqual(block);
  });

  it('cuts long texts and lists', () => {
    const long = 'x'.repeat(MAX_STRUCTURE_TEXT + 5);
    const out = boundStructure({
      situation: long,
      links: Array.from({ length: MAX_STRUCTURE_ITEMS + 5 }, () => link),
      options: [{ id: 'a', builds: { text: long, quote: long } }],
    })!;
    expect(out.situation).toHaveLength(MAX_STRUCTURE_TEXT);
    expect(out.links).toHaveLength(MAX_STRUCTURE_ITEMS);
    expect(out.options[0]!.builds!.quote).toHaveLength(MAX_STRUCTURE_TEXT);
  });

  it('leaves malformed items and fields out instead of failing', () => {
    expect(
      boundStructure({
        situation: 3,
        links: [null, { ...link, type: 'nope' }, { ...link, to: 'RFC-1' }, { ...link, basis: 1 }],
        options: [
          { builds: {} },
          {
            id: 'a',
            builds: 'x',
            undo: { level: 'never', text: ' ' },
            effects: [{ kind: 'boom' }, { kind: 'changes', target: 'x' }],
          },
          { id: 'b' },
        ],
      }),
    ).toEqual({
      links: [{ ...link, basis: 'inferred' }],
      options: [
        { id: 'a', undo: {}, effects: [{ kind: 'changes', basis: 'inferred' }] },
        { id: 'b' },
      ],
    });
    expect(boundStructure({})).toEqual({ links: [], options: [] });
  });
});
