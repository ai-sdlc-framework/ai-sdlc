/**
 * The prerequisites of a queued task (AISDLC-1982): the order stored on its manifest (`after`,
 * written in a brief, with `enqueue --after` or by a preflight refusal) plus the `dependencies:`
 * its task file has now. Every reader of the queue gets them from here, so a change of the file
 * reaches a task that is already queued.
 *
 * @module dispatch/prerequisites
 */

import path from 'node:path';

import { parseTaskFrontmatter } from '../deps/dependency-graph.js';
import { findTaskFileRelative } from '../dor/dispatch-readiness.js';
import type { DispatchManifest } from './types.js';
import { BOARD_ID_SOURCE } from './work-item-id.js';

const ID_RE = new RegExp(`^${BOARD_ID_SOURCE}$`);

export interface Prerequisites {
  ids: string[];
  /** The task file that could not be read; the task must then be held. */
  unreadable?: string;
}

/** The manifest fields the prerequisites come from. */
export type PrerequisiteSource = Pick<DispatchManifest, 'taskId' | 'after'> & {
  spec?: { taskFile?: string };
};

function dependenciesIn(file: string): string[] | undefined {
  try {
    const node = parseTaskFrontmatter(file, 'open');
    return node?.dependencies.map((d) => d.toUpperCase()).filter((d) => ID_RE.test(d));
  } catch {
    return undefined;
  }
}

function fromTaskFile(root: string, manifest: PrerequisiteSource): Prerequisites {
  const named = manifest.spec?.taskFile;
  let deps = named ? dependenciesIn(path.join(root, named)) : undefined;
  if (!deps) {
    // A renamed or completed task file is found again by its id.
    const found = findTaskFileRelative(manifest.taskId, root);
    deps = found ? dependenciesIn(path.join(root, found)) : undefined;
  }
  return deps
    ? { ids: deps }
    : { ids: [], unreadable: named ?? `of ${manifest.taskId} (none named)` };
}

/**
 * A reader of prerequisites that reads each task file at most once. With no repo root there is no
 * task file to read, and only the stored order applies.
 */
export function prerequisiteReader(
  root: string | undefined,
): (manifest: PrerequisiteSource) => Prerequisites {
  const files = new Map<string, Prerequisites>();
  return (manifest) => {
    const stored = Array.isArray(manifest.after) ? manifest.after : [];
    if (!root) return { ids: [...stored] };
    const key = `${manifest.taskId}\0${manifest.spec?.taskFile ?? ''}`;
    let file = files.get(key);
    if (!file) {
      file = fromTaskFile(root, manifest);
      files.set(key, file);
    }
    return { ...file, ids: [...new Set([...stored, ...file.ids])] };
  };
}
