/**
 * AISDLC-1495: a filing (task file, decision record) that cites no knowledge entry while the
 * retrieval index holds entries gets one warning line. Never refuses: a missing, empty or
 * unreadable index, or a non-sqlite adapter, yields no warning.
 */
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { loadRetrievalConfig } from './config.js';

/** Entry ids in the project's retrieval index; [] when it is missing or cannot be read. */
export function indexedEntryIds(projectRoot: string): string[] {
  try {
    const cfg = loadRetrievalConfig(projectRoot);
    if (cfg.adapter !== 'sqlite') return [];
    const path = isAbsolute(cfg.indexPath) ? cfg.indexPath : join(projectRoot, cfg.indexPath);
    if (!existsSync(path)) return [];
    const db = new Database(path, { readonly: true, fileMustExist: true });
    try {
      return (db.prepare('SELECT id FROM entries').all() as { id: string }[]).map((r) => r.id);
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `text` names any id as a whole token (not inside a longer id). */
export function citesAnyEntry(text: string, ids: readonly string[]): boolean {
  return ids.some((id) =>
    new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(id)}(?![A-Za-z0-9_-])`).test(text),
  );
}

/**
 * The warning line for a filing of `label` with `text`, or null when the index is empty or
 * missing or the text cites an entry id.
 */
export function knowledgeCitationWarning(
  projectRoot: string,
  label: string,
  text: string,
): string | null {
  const ids = indexedEntryIds(projectRoot);
  if (ids.length === 0 || citesAnyEntry(text, ids)) return null;
  return `[cli-file] warning: ${label} cites no knowledge entry id; query \`cli-context query <text>\` and cite the entries it finds in a \`## Context\` section`;
}
