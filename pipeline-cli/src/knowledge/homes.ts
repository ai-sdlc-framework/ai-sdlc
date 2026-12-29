/**
 * The homes table (RFC-0070 section 1): every kind of fact has one home. A layer whose adapter
 * is set is read where it lives; a new adapter needs a row here.
 *
 * @module knowledge/homes
 */

export interface Home {
  /** The layer name a hit carries. */
  kind: string;
  /** Home path or writing CLI, project-relative. */
  home: string;
  /** Read adapter id; null while the layer has none. */
  adapter: string | null;
  /** Record id namespace; null while the layer has none. */
  idPattern: RegExp | null;
}

const none = (kind: string, home: string): Home => ({
  kind,
  home,
  adapter: null,
  idPattern: null,
});

/** The layer of the entries in the knowledge store itself. */
export const STORE_LAYER = 'knowledge';

export const HOMES: readonly Home[] = [
  none('controls', 'CLAUDE.md, hook configuration, ai-sdlc-plugin/hooks/lib/prompt-rules.js'),
  none('file-rules', '.claude/rules'),
  none('reference', 'docs/operations'),
  { kind: 'decisions', home: '.ai-sdlc/_decisions', adapter: 'decisions', idPattern: /^DEC-\d+$/ },
  none('designs', 'spec/rfcs'),
  none('work', 'backlog'),
  none('preferences', 'the harness memory folder'),
  none('capabilities', 'tool, MCP and skill descriptions'),
  none('behaviour', 'code and tests'),
  none(STORE_LAYER, '.ai-sdlc/knowledge'),
];

/** The layer whose id namespace holds `id`; the knowledge store for every other id. */
export function layerOf(id: string): string {
  return HOMES.find((h) => h.idPattern?.test(id))?.kind ?? STORE_LAYER;
}
