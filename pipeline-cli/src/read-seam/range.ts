/**
 * Shared bounds of the RFC-0066 read seams (AISDLC-1556): a page of a list and a byte range of a
 * text, both enforced in code so no seam call can return an unbounded response.
 *
 * @module read-seam/range
 */

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;
export const DEFAULT_TEXT_BYTES = 32 * 1024;
export const MAX_TEXT_BYTES = 64 * 1024;

export interface PageRequest {
  offset?: number;
  limit?: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
  /** Offset of the next page, or null on the last page. */
  nextOffset: number | null;
}

export interface RangeRequest {
  /** Byte offset to start at. Default 0. */
  offset?: number;
  /** Maximum bytes returned; clamped to MAX_TEXT_BYTES. */
  maxBytes?: number;
}

export interface TextRange {
  text: string;
  offset: number;
  /** Bytes actually returned. */
  bytes: number;
  totalBytes: number;
  /** Offset to request next, or null when the text is complete. */
  nextOffset: number | null;
}

function nonNegInt(v: number | undefined, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback;
}

export function clampLimit(limit: number | undefined, max = MAX_PAGE_LIMIT): number {
  const n = nonNegInt(limit, DEFAULT_PAGE_LIMIT);
  return Math.min(Math.max(n, 1), max);
}

export function paginate<T>(all: readonly T[], req: PageRequest = {}): Page<T> {
  const offset = nonNegInt(req.offset, 0);
  const limit = clampLimit(req.limit);
  const items = all.slice(offset, offset + limit);
  const end = offset + items.length;
  return { items, total: all.length, offset, limit, nextOffset: end < all.length ? end : null };
}

const isContinuation = (b: number): boolean => (b & 0xc0) === 0x80;

/** A byte range of `text`, moved to UTF-8 character boundaries so no character is split. */
export function textRange(text: string, req: RangeRequest = {}): TextRange {
  const buf = Buffer.from(text, 'utf-8');
  const total = buf.length;
  const max = Math.min(Math.max(nonNegInt(req.maxBytes, DEFAULT_TEXT_BYTES), 1), MAX_TEXT_BYTES);
  let start = Math.min(nonNegInt(req.offset, 0), total);
  while (start < total && isContinuation(buf[start]!)) start++;
  let end = Math.min(start + max, total);
  while (end > start && end < total && isContinuation(buf[end]!)) end--;
  // A single character wider than the bound: emit it whole rather than stall.
  if (end === start && start < total) {
    end = start + 1;
    while (end < total && isContinuation(buf[end]!)) end++;
  }
  return {
    text: buf.subarray(start, end).toString('utf-8'),
    offset: start,
    bytes: end - start,
    totalBytes: total,
    nextOffset: end < total ? end : null,
  };
}
