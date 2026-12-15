/** A task title split as the conventional-commit form `type(scope)!: subject` (AISDLC-1617). */
export interface ParsedTitle {
  /** The commit type, absent when the title has no conventional prefix. */
  type?: string;
  scope?: string;
  breaking: boolean;
  /** The text after the prefix; the whole title when there is no prefix. */
  subject: string;
}

const PREFIX = /^([a-z]+)(?:\(([^()]*)\))?(!)?: (\S[\s\S]*)$/;

export function parseTitle(title: string): ParsedTitle {
  const m = PREFIX.exec(title.trim());
  if (!m) return { breaking: false, subject: title.trim() };
  return {
    type: m[1]!,
    ...(m[2] ? { scope: m[2] } : {}),
    breaking: m[3] === '!',
    subject: m[4]!,
  };
}

/** The subject for display: first letter capitalized, nothing else changed. */
export function displaySubject(subject: string): string {
  return subject.charAt(0).toUpperCase() + subject.slice(1);
}

export const SCOPE_PALETTE_SIZE = 8;
export const SCOPE_MAX_CHARS = 16;

/** A stable palette index for a scope (FNV-1a), the same on every row and every launch. */
export function scopeIndex(scope: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < scope.length; i++) {
    h ^= scope.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % SCOPE_PALETTE_SIZE;
}

/** A scope cut to {@link SCOPE_MAX_CHARS} characters with an ellipsis. */
export function shortScope(scope: string): string {
  const chars = [...scope];
  return chars.length > SCOPE_MAX_CHARS
    ? `${chars.slice(0, SCOPE_MAX_CHARS - 1).join('')}…`
    : scope;
}
