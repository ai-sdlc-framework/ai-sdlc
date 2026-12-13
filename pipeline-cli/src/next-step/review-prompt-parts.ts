/**
 * Split an oversized reviewer prompt into an ordered chain of part files (AISDLC-1589).
 *
 * One Read call returns a bounded slice of a file. A prompt past that bound made the reviewer page
 * through ranges and stop before the last line, where the diff-binding nonce marker lives, so
 * `persist-reviewer-artifacts.sh` refused the transcript. Each part here fits one Read call and
 * ends with the path of the next, so reading the chain to the end puts the marker in the transcript.
 * The marker check itself is unchanged. Design credit: fork PR #2623 for issue #2622.
 */

import { Buffer } from 'node:buffer';

/** Default part limits, measured against one Read call (see the AISDLC-1589 PR body). */
export const DEFAULT_PART_BYTES = 40_000;
export const PART_MAX_LINES = 1_500;

/** Header and next-part footer reserve, so a part file stays inside the byte limit. */
const OVERHEAD_BYTES = 400;

export const NEXT_PART_PREFIX = 'Next part (read it next, then continue): ';

/** The byte limit: `AI_SDLC_REVIEW_PROMPT_PART_BYTES` when it is a positive integer. */
export function partByteLimit(env: NodeJS.ProcessEnv): number {
  const raw = env.AI_SDLC_REVIEW_PROMPT_PART_BYTES;
  const n = raw === undefined ? NaN : Number(raw);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_PART_BYTES;
}

export function partHeader(index: number, total: number): string {
  return (
    `Review prompt part ${index} of ${total}. Read every part in order; ` +
    `the review marker is the last line of part ${total}.\n\n`
  );
}

/**
 * Split on line boundaries into bodies of at most `byteLimit` bytes and `PART_MAX_LINES` lines.
 * A single line over the limit stays whole in a body of its own. Concatenating the bodies gives
 * `text` back byte for byte.
 */
export function splitPromptBodies(text: string, byteLimit: number): string[] {
  const budget = Math.max(1, byteLimit - OVERHEAD_BYTES);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const bodies: string[] = [];
  let cur: string[] = [];
  let curBytes = 0;
  const flush = (): void => {
    if (cur.length > 0) bodies.push(cur.join(''));
    cur = [];
    curBytes = 0;
  };
  for (const line of lines) {
    const bytes = Buffer.byteLength(line, 'utf8');
    if (cur.length > 0 && (curBytes + bytes > budget || cur.length >= PART_MAX_LINES)) flush();
    cur.push(line);
    curBytes += bytes;
    if (bytes > budget) flush();
  }
  flush();
  return bodies;
}

/** True when `text` fits one file under both limits. */
export function fitsOnePart(text: string, byteLimit: number): boolean {
  if (Buffer.byteLength(text, 'utf8') > byteLimit) return false;
  return (text.match(/\n/g)?.length ?? 0) <= PART_MAX_LINES;
}

/** The part file names for `<base>.md`: `<base>.part-<i>-of-<n>.md`. */
export function partFileName(baseName: string, index: number, total: number): string {
  return baseName.replace(/\.md$/, `.part-${index}-of-${total}.md`);
}

/**
 * Write `text` as `baseName` when it fits one Read call, else as a part chain. Returns the file the
 * reviewer starts at and, for a chain, every part path in order.
 */
export function writePromptParts(
  text: string,
  baseName: string,
  env: NodeJS.ProcessEnv,
  write: (name: string, content: string) => string,
): { promptFile: string; promptParts?: string[] } {
  const limit = partByteLimit(env);
  if (fitsOnePart(text, limit)) return { promptFile: write(baseName, text) };
  const bodies = splitPromptBodies(text, limit);
  const total = bodies.length;
  if (total <= 1) return { promptFile: write(baseName, text) };
  // The directory is the same for every part, so the next path is known from the previous write.
  const names = bodies.map((_, i) => partFileName(baseName, i + 1, total));
  const dir = write(names[0], '').slice(0, -names[0].length);
  const paths = names.map((n) => `${dir}${n}`);
  bodies.forEach((body, i) => {
    const next = i < total - 1 ? `\n${NEXT_PART_PREFIX}${paths[i + 1]}\n` : '';
    write(names[i], `${partHeader(i + 1, total)}${body}${next}`);
  });
  return { promptFile: paths[0], promptParts: paths };
}
