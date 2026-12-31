/**
 * AISDLC-1937: readers for `gh api` output shared by `flipReady` and the reconciler. Kept free of
 * process-running imports so the reconciler can load it without the async runner.
 *
 * @module steps/pr-reviews
 */

export function readJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/**
 * Split `gh api --paginate` output (one JSON document per page, back to back)
 * into its documents. Returns null when any page fails to parse.
 */
export function readPages(text: string): unknown[] | null {
  const docs: unknown[] = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0 && start >= 0) {
        const doc = readJson<unknown>(text.slice(start, i + 1));
        if (doc === null) return null;
        docs.push(doc);
        start = -1;
      }
    }
  }
  return depth === 0 && docs.length > 0 ? docs : null;
}

/**
 * Whether the output of `gh api --paginate .../pulls/N/reviews` shows an outstanding
 * CHANGES_REQUESTED review: each reviewer's latest state that is not a comment counts.
 * Returns null when the reviews were not read (the caller must not flip).
 */
export function changesRequestedIn(stdout: string): boolean | null {
  const pages = readPages(stdout);
  if (!pages || !pages.every((p) => Array.isArray(p))) return null;
  const latest = new Map<string, string>();
  for (const r of pages.flat() as Array<{ user?: { login?: string }; state: string }>) {
    if (r.state === 'COMMENTED' || r.state === 'PENDING') continue;
    latest.set(r.user?.login ?? '', r.state);
  }
  return [...latest.values()].includes('CHANGES_REQUESTED');
}
