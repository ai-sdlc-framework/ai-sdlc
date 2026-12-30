/**
 * Containment check for transcript files (RFC-0072, AISDLC-1903): a file is read only when it is a
 * regular file inside its expected folder after links are resolved.
 */

import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/** The real path of `file` when it is a regular file inside `root`; else why not. */
export function containedFile(
  root: string,
  file: string,
): { file: string } | 'missing' | 'refused' {
  const outside = (base: string, target: string): boolean => {
    const rel = path.relative(base, target);
    return rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  };
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    // Nothing to resolve: still tell a deleted transcript from a path that was never inside.
    return outside(path.resolve(root), path.resolve(file)) ? 'refused' : 'missing';
  }
  try {
    if (outside(realpathSync(root), real) || !statSync(real).isFile()) return 'refused';
  } catch {
    return 'refused';
  }
  return { file: real };
}
