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

/**
 * Allowlisted keys with numbers, booleans and safe labels; `stages` maps a label to a number,
 * `sample` is the one nested value.
 */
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
  if (typeof input.sample === 'object' && input.sample !== null) {
    out.sample = sanitizeSample(input.sample, 0);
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

const SAMPLE_KEY = /^[A-Za-z]{1,24}$/;
const MAX_SAMPLE_DEPTH = 6;
const MAX_SAMPLE_ITEMS = 500;

/**
 * The one nested value a record may carry (`attrs.sample`, the resource sample): numbers,
 * booleans, null and safe labels in arrays and plain objects, bounded in depth and length. A
 * string that is not a safe label is replaced, so the shape of the sample stays readable.
 */
function sanitizeSample(v: unknown, depth: number): unknown {
  if (isNumber(v) || typeof v === 'boolean') return v;
  if (typeof v === 'string') return safeLabel(v) ?? REDACTED;
  if (typeof v !== 'object' || v === null || depth >= MAX_SAMPLE_DEPTH) return null;
  if (Array.isArray(v)) {
    return v.slice(0, MAX_SAMPLE_ITEMS).map((x) => sanitizeSample(x, depth + 1));
  }
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k, x]) => SAMPLE_KEY.test(k) && x !== undefined)
      .map(([k, x]) => [k, sanitizeSample(x, depth + 1)]),
  );
}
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
