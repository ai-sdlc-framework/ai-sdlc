/**
 * The extensions as the desktop app shows them (AISDLC-1910, RFC-0073 phase 1): the list of
 * `extensions.ts`, filtered and paged, and one item. Every answer is bounded. It reads only.
 */

import {
  listExtensions,
  showExtension,
  type ExtensionDetail,
  type ExtensionItem,
  type ExtensionKind,
} from './extensions.js';
import { readDeps, type ReadTarget } from './read.js';
import type { CommandRunner } from './types.js';

export const DEFAULT_EXTENSION_PAGE = 100;
export const MAX_EXTENSION_PAGE = 200;
/** The most problems one answer names. */
export const MAX_EXTENSION_PROBLEMS = 50;
/** The most characters of a name, a reason or a problem. */
export const MAX_EXTENSION_LABEL = 500;
export const MAX_EXTENSION_PATH = 4096;

export interface ExtensionPageOptions {
  kind?: ExtensionKind;
  /** Keeps the items whose name, source or plugin holds this text, ignoring case. */
  query?: string;
  offset?: number;
  limit?: number;
}

export interface ExtensionPage {
  ok: true;
  items: ExtensionItem[];
  /** How many items match the filters, not only those of the page. */
  total: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
  problems: string[];
}

type Refusal = { ok: false; reason: string };

const cut = (text: string, max = MAX_EXTENSION_LABEL): string => text.slice(0, max);

function bounded(item: ExtensionItem): ExtensionItem {
  return {
    ...item,
    name: cut(item.name),
    file: cut(item.file, MAX_EXTENSION_PATH),
    ...(item.reason === undefined ? {} : { reason: cut(item.reason) }),
    ...(item.plugin === undefined ? {} : { plugin: cut(item.plugin) }),
  };
}

function problemsOf(problems: readonly string[]): string[] {
  const shown = problems.slice(0, MAX_EXTENSION_PROBLEMS).map((p) => cut(p));
  if (problems.length > shown.length) shown.push(`${problems.length - shown.length} more problems`);
  return shown;
}

/** The errors of the readers name files and folders, never their content. */
function guarded<T>(read: () => T): T | Refusal {
  try {
    return read();
  } catch (err) {
    return { ok: false, reason: cut((err as Error).message) };
  }
}

/** One page of the items that match, in the order of the full list. */
export function readExtensionPage(
  target: ReadTarget,
  options: ExtensionPageOptions = {},
  run?: CommandRunner,
): ExtensionPage | Refusal {
  return guarded(() => {
    const list = listExtensions(readDeps(target, run));
    const query = options.query?.trim().toLowerCase() ?? '';
    const matching = list.items.filter(
      (i) =>
        (options.kind === undefined || i.kind === options.kind) &&
        (query === '' ||
          [i.name, i.source, i.plugin ?? ''].some((v) => v.toLowerCase().includes(query))),
    );
    const offset = options.offset ?? 0;
    const limit = Math.min(
      Math.max(options.limit ?? DEFAULT_EXTENSION_PAGE, 1),
      MAX_EXTENSION_PAGE,
    );
    const items = matching.slice(offset, offset + limit).map(bounded);
    const end = offset + items.length;
    return {
      ok: true,
      items,
      total: matching.length,
      offset,
      limit,
      nextOffset: end < matching.length ? end : null,
      problems: problemsOf(list.problems),
    };
  });
}

/** One item with its text, by a kind and an id of the list. */
export function readExtensionDetail(
  target: ReadTarget,
  kind: ExtensionKind,
  id: string,
  run?: CommandRunner,
): ExtensionDetail {
  return guarded(() => {
    const detail = showExtension(readDeps(target, run), kind, id);
    if (!detail.ok) return detail;
    return { ...detail, item: bounded(detail.item), problems: problemsOf(detail.problems) };
  });
}
