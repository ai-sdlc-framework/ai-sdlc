/**
 * The `structure` block of an evidence ledger as the `decisions.evidence` read serves it
 * (AISDLC-1745). The stored block is not trusted: the read must stay within the contract's limits
 * even for a ledger that fails its check, so texts and lists are cut and malformed items left out.
 * The checker reports them; this only keeps one bad item from failing the whole read.
 *
 * @module decisions/structure-view
 */

/** The longest text of the block the read serves. */
export const MAX_STRUCTURE_TEXT = 1000;
/** The most links, options, or effects per option the read serves. */
export const MAX_STRUCTURE_ITEMS = 50;

export interface StructureQuoted {
  text?: string;
  quote?: string;
}

export interface StructureView {
  situation?: string;
  links: {
    to: string;
    type: 'settles' | 'shapes' | 'relates' | 'rests-on';
    basis: 'quoted' | 'inferred';
    quote?: string;
    note?: string;
  }[];
  options: {
    id: string;
    builds?: StructureQuoted;
    undo?: StructureQuoted & { level?: 'easy' | 'hard' | 'person' };
    effects?: (StructureQuoted & {
      kind: 'moot' | 'changes' | 'opens';
      target?: string;
      basis: 'quoted' | 'inferred';
    })[];
  }[];
}

type Rec = Record<string, unknown>;

const DEC_ID = /^DEC-\d{4,}$/;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

const items = (v: unknown): Rec[] =>
  Array.isArray(v) ? v.filter(isRec).slice(0, MAX_STRUCTURE_ITEMS) : [];

const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined =>
  allowed.find((a) => a === v);

/** `{ [key]: text }` cut to the limit, or nothing when there is no text. */
function textOf<K extends string>(key: K, v: unknown): { [P in K]?: string } {
  return (
    typeof v === 'string' && v.trim() !== '' ? { [key]: v.slice(0, MAX_STRUCTURE_TEXT) } : {}
  ) as { [P in K]?: string };
}

const quoted = (v: Rec): StructureQuoted => ({
  ...textOf('text', v.text),
  ...textOf('quote', v.quote),
});

/** A basis that is not `quoted` is shown as inferred: the reader is asked to doubt it. */
const basisOf = (v: unknown): 'quoted' | 'inferred' => (v === 'quoted' ? 'quoted' : 'inferred');

/** The served form of a stored block, or undefined when the ledger has no block object. */
export function boundStructure(raw: unknown): StructureView | undefined {
  if (!isRec(raw)) return undefined;
  return {
    ...textOf('situation', raw.situation),
    links: items(raw.links).flatMap((l) => {
      const type = oneOf(l.type, ['settles', 'shapes', 'relates', 'rests-on']);
      if (!type || typeof l.to !== 'string' || !DEC_ID.test(l.to)) return [];
      return [
        {
          to: l.to,
          type,
          basis: basisOf(l.basis),
          ...textOf('quote', l.quote),
          ...textOf('note', l.note),
        },
      ];
    }),
    options: items(raw.options).flatMap((o) => {
      if (typeof o.id !== 'string' || o.id === '') return [];
      const undo = isRec(o.undo) ? o.undo : null;
      const level = oneOf(undo?.level, ['easy', 'hard', 'person']);
      return [
        {
          id: o.id.slice(0, MAX_STRUCTURE_TEXT),
          ...(isRec(o.builds) ? { builds: quoted(o.builds) } : {}),
          ...(undo ? { undo: { ...quoted(undo), ...(level ? { level } : {}) } } : {}),
          ...(Array.isArray(o.effects)
            ? {
                effects: items(o.effects).flatMap((e) => {
                  const kind = oneOf(e.kind, ['moot', 'changes', 'opens']);
                  if (!kind) return [];
                  const target =
                    typeof e.target === 'string' && DEC_ID.test(e.target) ? e.target : undefined;
                  return [
                    {
                      kind,
                      ...(target ? { target } : {}),
                      basis: basisOf(e.basis),
                      ...quoted(e),
                    },
                  ];
                }),
              }
            : {}),
        },
      ];
    }),
  };
}
