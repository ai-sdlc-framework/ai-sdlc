/**
 * What may reach the shared log: short labels from a known set of keys, and text with anything
 * shaped like a credential removed (RFC-0071, AISDLC-1691).
 *
 * @module log/redact
 */

/** A label is a short plain phrase: letters, digits, space, `.`, `_`, `:`, `-`. */
const SAFE_LABEL = /^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,79}$/;
/** Anything that looks like a credential, or a long opaque run, is never written. */
const SECRET_LIKE =
  /(gh[pousr]_|github_pat_|sk-ant-|sk-[A-Za-z0-9]{12}|xox[abprs]-|AKIA[0-9A-Z]{8}|bearer|token|secret|passw|credential|api[-_ ]?key|[A-Za-z0-9_-]{32,})/i;

/** The label when it is safe to store, else undefined. */
export function safeLabel(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (!SAFE_LABEL.test(s) || SECRET_LIKE.test(s)) return undefined;
  return s;
}

/** The `attrs` keys that are written. Every other key is dropped. */
const ATTR_KEYS = [
  'call',
  'code',
  'count',
  'durationMs',
  'exitCode',
  'name',
  'port',
  'reason',
  'signal',
  'stage',
  'status',
  'sub',
  'totalMs',
] as const;
const MAX_STAGES = 50;

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Allowlisted keys with numbers, booleans and safe labels; `stages` maps a label to a number. */
export function sanitizeAttrs(input: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ATTR_KEYS) {
    const v = input[key];
    if (isNumber(v) || typeof v === 'boolean') out[key] = v;
    else {
      const label = safeLabel(v);
      if (label !== undefined) out[key] = label;
    }
  }
  if (typeof input.stages === 'object' && input.stages !== null) {
    out.stages = Object.fromEntries(
      Object.entries(input.stages)
        .filter(([k, v]) => safeLabel(k) !== undefined && isNumber(v))
        .slice(0, MAX_STAGES),
    );
  }
  return out;
}

const REDACTED = '[redacted]';
const MAX_SCAN = 4000;
const MAX_TEXT = 500;
const MAX_FRAMES = 20;

/**
 * The first line of `text` with credentials replaced, cut to a bounded length. Only the first
 * line is kept, so a prompt or a command output carried in a message is not written.
 */
export function redactText(text: unknown): string {
  return String(text ?? '')
    .split('\n', 1)[0]!
    .slice(0, MAX_SCAN)
    .replace(/:\/\/[^/\s@]{1,200}@/g, `://${REDACTED}@`)
    .replace(/(gh[pousr]_|github_pat_|sk-|xox[abprs]-|AKIA)[A-Za-z0-9_-]{6,}/g, REDACTED)
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, REDACTED)
    .replace(/\bbearer\s+\S+/gi, `Bearer ${REDACTED}`)
    .replace(
      /(token|secret|password|passwd|credential|api[-_]?key)(["']?\s{0,3}[=:]\s{0,3}["']?)[^\s"',;]+/gi,
      `$1$2${REDACTED}`,
    )
    .replace(/[A-Za-z0-9_+=-]{32,}/g, (run) => (/\d/.test(run) ? REDACTED : run))
    .slice(0, MAX_TEXT);
}

export interface LogError {
  name: string;
  message: string;
  stack: string;
}

/** An error reduced to its name, the first line of its message and its stack frames. */
export function sanitizeError(err: unknown): LogError {
  const e = err instanceof Error ? err : new Error(String(err));
  return {
    name: safeLabel(e.name) ?? 'Error',
    message: redactText(e.message),
    stack: (e.stack ?? '')
      .split('\n')
      .filter((l) => /^\s+at /.test(l))
      .slice(0, MAX_FRAMES)
      .map(redactText)
      .join('\n'),
  };
}
