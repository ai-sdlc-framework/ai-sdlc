/**
 * Backlog.md documents (`doc-N - Title.md`) as a second source of plans (AISDLC-1801), read from
 * the folder `plans.docsDir` names in `.ai-sdlc/adopter-authoring.yaml`. Read-only.
 *
 * @module read-seam/plan-docs
 */
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseTaskFrontmatter } from '../backlog/reader.js';
import { loadAdopterAuthoringConfig } from '../import-spec/config.js';

export interface PlanDoc {
  id: string;
  title: string;
  /** The frontmatter `status`, or {@link NO_STATUS}. */
  lifecycle: string;
  filePath: string;
}

export const NO_STATUS = 'no status';

const DOC_FILE = /^(doc-\d+(?:\.\d+)*)(?:\s+-\s+(.*?))?\.md$/i;
const DOC_ID = /^doc-\d+(?:\.\d+)*$/i;

/** Superseded and archived documents sort after all others. */
export const isRetired = (status: string): boolean =>
  /^(superseded|archived)$/i.test(status.trim());

function isWithin(dir: string, target: string): boolean {
  const rel = relative(dir, target);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/**
 * The real path of the configured folder; null without `plans.docsDir` or when the folder does not
 * exist. Throws when the path leaves the project root, lexically or through a symlink.
 */
export function resolvePlanDocsDir(projectRoot: string): string | null {
  let docsDir: string | undefined;
  try {
    docsDir = loadAdopterAuthoringConfig({ workDir: projectRoot }).plans?.docsDir;
  } catch {
    return null; // Malformed config: the RFC reader falls back the same way.
  }
  if (!docsDir) return null;
  const refused = () =>
    new Error(`plans.docsDir is refused: ${docsDir} is outside the project root`);
  const root = resolve(projectRoot);
  const dir = resolve(root, docsDir);
  if (!isWithin(root, dir)) throw refused();
  const real = realOrNull(dir);
  if (real === null) return null;
  if (!isWithin(realpathSync(root), real)) throw refused();
  return real;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** The `doc-N` documents of the configured folder; a file that links outside it is skipped. */
export function readPlanDocs(projectRoot: string): PlanDoc[] {
  const dir = resolvePlanDocsDir(projectRoot);
  if (dir === null) return [];
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return [];
  }
  const byId = new Map<string, PlanDoc>();
  for (const name of names) {
    const match = DOC_FILE.exec(name);
    if (!match) continue;
    const filePath = realOrNull(join(dir, name));
    if (filePath === null || !isWithin(dir, filePath)) continue;
    let content: string;
    try {
      content = readFileSync(filePath, 'utf-8');
    } catch {
      continue;
    }
    const fm = parseTaskFrontmatter(content.replace(/\r\n/g, '\n')) ?? {};
    const own = text(fm.id);
    const id = DOC_ID.test(own) ? own : match[1]!;
    if (byId.has(id.toLowerCase())) continue;
    byId.set(id.toLowerCase(), {
      id,
      title: text(fm.title) || match[2] || id,
      lifecycle: text(fm.status) || NO_STATUS,
      filePath,
    });
  }
  return [...byId.values()];
}

const GOAL_HEADING = /^#{1,6}\s+(?:\d+(?:\.\d+)*\.?\s+)?(?:Goals?|Objective|Outcome)\s*:?\s*$/i;

/**
 * The first paragraph under a Goal, Goals, Objective or Outcome heading; '' when that section has
 * no text, null when there is no such heading. A heading inside a code fence does not count.
 */
export function docGoalText(content: string, maxChars: number): string | null {
  const para: string[] = [];
  let found = false;
  let fenced = false;
  for (const line of content.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      if (para.length) break;
      fenced = !fenced;
      continue;
    }
    if (!found) {
      found = !fenced && GOAL_HEADING.test(line);
      continue;
    }
    if (!fenced && /^#{1,6}\s/.test(line)) break;
    if (line.trim() === '' || /^---\s*$/.test(line)) {
      if (para.length) break;
      continue;
    }
    para.push(line.trim());
  }
  return found ? para.join(' ').slice(0, maxChars) : null;
}

/** Whether a task's `references:` or `documentation:` names the document by its whole id. */
export function taskLinksDoc(task: { extras: Record<string, unknown> }, docId: string): boolean {
  const id = docId.toLowerCase().replace(/\./g, '\\.');
  const re = new RegExp(`(^|[^a-z0-9_-])${id}(?![a-z0-9_]|\\.\\d)`, 'i');
  return [task.extras.references, task.extras.documentation].some(
    (list) => Array.isArray(list) && list.some((r) => typeof r === 'string' && re.test(r)),
  );
}
