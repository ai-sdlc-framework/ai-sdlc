/**
 * Which untracked files of a kept worktree are residue and which are real work (AISDLC-1645).
 * Pure rules, fail-safe: a tracked change, or an untracked path no rule names, is real work.
 *
 * @module hierarchy/worktree-residue
 */

import { RUNTIME_GITIGNORE_PATHS } from '../config-manifest/runtime-gitignore.js';

export type ResidueKind = 'runtime' | 'dependency' | 'build' | 'work';

export interface ResidueVerdict {
  kind: ResidueKind;
  /**
   * The .gitignore line that would hide the path. Absent for real work and for the
   * committed ledgers, which must never be ignored (AISDLC-967).
   */
  pattern?: string;
}

/** Committed by the PR that produces them: residue when left behind, never ignored. */
const COMMITTED_LEDGERS = ['.ai-sdlc/reviews/', '.ai-sdlc/transcript-leaves/'];

/** Protected-scope captures are not disposable, whatever the ignore list says. */
const NEVER_RESIDUE = ['.ai-sdlc/knowledge-protected/', '.worktrees/'];

const RUNTIME_PATHS = RUNTIME_GITIGNORE_PATHS.filter((p) => !NEVER_RESIDUE.includes(p));

const DEPENDENCY_DIRS = ['node_modules', '.venv'];
const CACHE_DIRS = ['.next', '.turbo', '__pycache__', '.pytest_cache'];
/** Names a source tree may also use, so they need the extra checks below. */
const OUTPUT_DIRS = ['dist', 'build', 'coverage'];
const SOURCE_ROOTS = ['src', 'scripts'];
const SOURCE_FILE = /\.(tsx?|jsx|py|rs|go|java|rb|sql|sh|md|prisma|proto|tf)$/i;

export function classifyResiduePath(path: string): ResidueVerdict {
  if (COMMITTED_LEDGERS.some((p) => path.startsWith(p))) return { kind: 'runtime' };
  const runtime = RUNTIME_PATHS.find((p) => {
    // A trailing `*` names a family of files, such as the index rebuild temporaries.
    if (p.endsWith('*')) return path.startsWith(p.slice(0, -1));
    return p.endsWith('/') ? path.startsWith(p) : path === p;
  });
  if (runtime) return { kind: 'runtime', pattern: runtime };

  const segments = path.split('/').filter((s) => s !== '');
  const dep = segments.find((s) => DEPENDENCY_DIRS.includes(s));
  // No trailing slash: a symlinked dependency directory is a file to git.
  if (dep) return { kind: 'dependency', pattern: dep };
  // A nested repository shows as one `dir/` entry and may hold anything.
  if (path.endsWith('/')) return { kind: 'work' };

  const name = segments[segments.length - 1] ?? '';
  const dirs = segments.slice(0, -1);
  const cache = dirs.find((s) => CACHE_DIRS.includes(s));
  if (cache) return { kind: 'build', pattern: `${cache}/` };
  if (name.endsWith('.tsbuildinfo')) return { kind: 'build', pattern: '*.tsbuildinfo' };
  if (name.endsWith('.pyc')) return { kind: 'build', pattern: '*.pyc' };
  if (name === '.DS_Store') return { kind: 'build', pattern: '.DS_Store' };

  const at = dirs.findIndex((s) => OUTPUT_DIRS.includes(s));
  const underSource = dirs.slice(0, at).some((s) => SOURCE_ROOTS.includes(s));
  if (at >= 0 && !underSource && (name.endsWith('.d.ts') || !SOURCE_FILE.test(name))) {
    return { kind: 'build', pattern: `${dirs[at]}/` };
  }
  return { kind: 'work' };
}

export interface StatusEntry {
  /** Two-letter porcelain code; `??` is untracked. */
  code: string;
  path: string;
}

/** Parse `git status --porcelain -z`. A rename or copy carries its source as an extra field. */
export function parseStatusZ(out: string): StatusEntry[] {
  const fields = out.split('\0');
  const entries: StatusEntry[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]!;
    if (field.length < 4) continue;
    const code = field.slice(0, 2);
    entries.push({ code, path: field.slice(3) });
    if (code.includes('R') || code.includes('C')) i++;
  }
  return entries;
}

/** The entries that are real work: every tracked change and every unrecognised untracked path. */
export function realWork(entries: readonly StatusEntry[]): string[] {
  return entries
    .filter((e) => e.code !== '??' || classifyResiduePath(e.path).kind === 'work')
    .map((e) => e.path);
}
