/**
 * Repoint frontmatter `references` when a task file moves (AISDLC-1727), so
 * completing a task does not leave other tasks naming a path that is gone.
 *
 * Only an entry that is exactly the old path is edited, and only its `tasks`
 * directory segment changes: quoting, line folding, line endings, body text and
 * every other field stay byte for byte.
 *
 * @module backlog/rewrite-references
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OLD_DIR = 'backlog/tasks/';
const NEW_DIR = 'backlog/completed/';

/** A YAML scalar as written on one (already folded) line, without quotes or comment. */
function scalarValue(text: string): string {
  const single = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(text);
  if (single) return single[1]!.replace(/''/g, "'");
  const double = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/.exec(text);
  if (double) return double[1]!.replace(/\\(["\\])/g, '$1');
  return text.replace(/\s+#.*$/, '').trim();
}

/** Value of a block-list item: `first` follows the dash, `rest` are its continuation lines. */
function itemValue(first: string, rest: string[]): string {
  const blockScalar = /^[>|][+-]?$/.test(first);
  const parts = blockScalar ? rest : [first, ...rest];
  const folded = parts
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .join(' ');
  return blockScalar ? folded : scalarValue(folded);
}

/** Repoint matching entries of an inline `[a, b]` list, which may span lines. */
function rewriteFlow(region: string, oldPath: string): string {
  return region.replace(
    /([[,]\s*)('(?:[^']|'')*'|"(?:[^"\\]|\\.)*"|[^,[\]'"]+)(?=\s*[,\]])/g,
    (whole, lead: string, item: string) =>
      scalarValue(item.trim().replace(/\s*\n\s*/g, ' ')) === oldPath
        ? lead + item.replace(OLD_DIR, NEW_DIR)
        : whole,
  );
}

/**
 * Return `raw` with every frontmatter `references` entry equal to `oldPath`
 * moved to `backlog/completed/`. Returns `raw` itself when nothing matches.
 */
export function repointReferences(raw: string, oldPath: string): string {
  const fm = /^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/.exec(raw);
  if (!fm) return raw;
  const lines = fm[0].split('\n');
  const start = lines.findIndex((l) => /^references:/.test(l));
  if (start === -1) return raw;
  let end = start + 1;
  // The list runs until the next top-level key or the closing fence.
  while (end < lines.length - 1 && /^(\s|-|\]|#|$)/.test(lines[end]!)) end += 1;

  if (/^references:\s*\[/.test(lines[start]!)) {
    const region = lines.slice(start, end).join('\n');
    lines.splice(start, end - start, ...rewriteFlow(region, oldPath).split('\n'));
  } else {
    for (let i = start + 1; i < end; i++) {
      const item = /^(\s*)-\s+(.*?)\s*$/.exec(lines[i]!);
      if (!item) continue;
      let next = i + 1;
      while (next < end && /^(\s*)/.exec(lines[next]!)![1]!.length > item[1]!.length) next += 1;
      if (itemValue(item[2]!, lines.slice(i + 1, next)) !== oldPath) continue;
      // A path cannot fold inside its directory segment (no space there).
      for (let j = i; j < next; j++) {
        if (!lines[j]!.includes(OLD_DIR)) continue;
        lines[j] = lines[j]!.replace(OLD_DIR, NEW_DIR);
        break;
      }
    }
  }

  const rewritten = lines.join('\n');
  return rewritten === fm[0] ? raw : rewritten + raw.slice(fm[0].length);
}

/**
 * Repoint every task under `<rootDir>/backlog/{tasks,completed}` that references
 * `backlog/tasks/<fileName>` to its `backlog/completed/` path. Returns the
 * changed files relative to `rootDir`.
 */
export function rewriteTaskReferences(rootDir: string, fileName: string): string[] {
  const oldPath = `${OLD_DIR}${fileName}`;
  const changed: string[] = [];
  for (const dir of ['tasks', 'completed']) {
    const abs = join(rootDir, 'backlog', dir);
    if (!existsSync(abs)) continue;
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      // isFile() is false for a symlink: never write through one.
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const file = join(abs, entry.name);
      const raw = readFileSync(file, 'utf8');
      const next = repointReferences(raw, oldPath);
      if (next === raw) continue;
      writeFileSync(file, next, 'utf8');
      changed.push(`backlog/${dir}/${entry.name}`);
    }
  }
  return changed.sort();
}
