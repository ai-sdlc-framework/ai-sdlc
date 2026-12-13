/**
 * Memory folder read seam (RFC-0066 section 1, AISDLC-1556), published as
 * `@ai-sdlc/pipeline-cli/memory`. Strictly read-only; takes the project root explicitly.
 *
 * @module read-seam/memory
 */
import { existsSync, statSync } from 'node:fs';
import { readMemoryFolder } from '../memory-dream/notes.js';
import { resolveMemoryDir } from '../memory-dream/resolve-dir.js';
import { paginate, textRange, type Page, type PageRequest, type RangeRequest } from './range.js';
import type { TextRange } from './range.js';

export interface MemoryOptions {
  /** Home directory used to resolve the default memory folder (tests). */
  home?: string;
}

export interface MemoryNoteSummary {
  file: string;
  name: string;
  description: string;
  type: string;
  bytes: number;
}

export type MemoryShowResult =
  | ({ ok: true; file: string; name: string; type: string } & TextRange)
  | { ok: false; error: 'not-found'; file: string };

function readNotes(projectRoot: string, opts: MemoryOptions) {
  const dir = resolveMemoryDir({ projectDir: projectRoot, home: opts.home });
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readMemoryFolder(dir).notes;
}

/** One page of the memory notes (the index file is not a note). */
export function listMemory(
  projectRoot: string,
  page: PageRequest = {},
  opts: MemoryOptions = {},
): Page<MemoryNoteSummary> {
  const notes = readNotes(projectRoot, opts).map((n) => ({
    file: n.file,
    name: n.name,
    description: n.description,
    type: n.type,
    bytes: n.bytes,
  }));
  return paginate(notes, page);
}

/** The text of one memory note by file name, as a byte range no larger than the seam bound. */
export function showMemory(
  projectRoot: string,
  file: string,
  range: RangeRequest = {},
  opts: MemoryOptions = {},
): MemoryShowResult {
  const note = readNotes(projectRoot, opts).find((n) => n.file === file);
  if (!note) return { ok: false, error: 'not-found', file };
  return {
    ok: true,
    file: note.file,
    name: note.name,
    type: note.type,
    ...textRange(note.raw, range),
  };
}
