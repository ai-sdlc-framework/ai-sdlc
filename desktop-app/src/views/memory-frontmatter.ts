/**
 * A memory file starts with a `---` block of `key: value` lines, some nested under a parent key.
 * The view shows those as a header, so they are split from the body here. A block that never
 * closes is not metadata: the whole file stays body.
 */
export interface MemoryParts {
  meta: { key: string; value: string }[];
  body: string;
}

const unquote = (v: string) => v.replace(/^(["'])(.*)\1$/, '$2');

export function splitMemory(text: string): MemoryParts {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/.exec(src);
  if (!m) return { meta: [], body: src };
  const meta: MemoryParts['meta'] = [];
  for (const line of (m[1] ?? '').split('\n')) {
    const pair = /^\s*([\w-]+):(?:\s+(.*))?$/.exec(line);
    if (pair) {
      // `>` and `|` only announce that the value is on the lines below.
      const value = (pair[2] ?? '').trim().replace(/^[>|][+-]?$/, '');
      meta.push({ key: pair[1]!, value: unquote(value) });
    } else if (meta.length > 0 && line.trim()) {
      const last = meta.at(-1)!;
      last.value = `${last.value} ${line.trim()}`.trim();
    }
  }
  // A key with no value is only the parent of the keys nested under it.
  return { meta: meta.filter((x) => x.value), body: src.slice(m[0].length) };
}
