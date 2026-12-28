/** The block structure of the Markdown subset that `Markdown.tsx` draws. */
export interface ListItem {
  /** Set for a check box item. */
  checked?: boolean;
  /** The first paragraph of the item, drawn without a `<p>`. */
  text: string;
  blocks: Block[];
}

export type Block =
  | { kind: 'p'; text: string }
  | { kind: 'h'; level: number; text: string }
  | { kind: 'ul' | 'ol'; start: number; items: ListItem[] }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'hr' };

const FENCE = /^(\s*)(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^\s*>[ \t]?/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)(.*)$/;
// Each `\s*` follows a fixed character, so a long run of spaces matches one way only.
const TABLE_RULE = /^\s*(?:\|\s*)?:?-+:?\s*(?:\|\s*:?-+:?\s*)*(?:\|\s*)?$/;

const indentOf = (line: string) => line.length - line.trimStart().length;

/** The cells of a table line; `\|` is a pipe inside a cell. */
function cells(line: string): string[] {
  const parts = line.trim().split(/(?<!\\)\|/);
  if (parts[0] === '') parts.shift();
  if (parts.at(-1) === '') parts.pop();
  return parts.map((c) => c.trim().replace(/\\\|/g, '|'));
}

const startsTable = (lines: string[], i: number) =>
  lines[i]!.includes('|') && !!lines[i + 1]?.includes('|') && TABLE_RULE.test(lines[i + 1]!);

const startsBlock = (lines: string[], i: number) =>
  [FENCE, HEADING, RULE, QUOTE, ITEM].some((re) => re.test(lines[i]!)) || startsTable(lines, i);

/** The lines of the list item that starts at `at`, without its indent, and where it ends. */
function itemLines(lines: string[], at: number) {
  const m = ITEM.exec(lines[at]!)!;
  const indent = m[1]!.length;
  const column = indent + m[2]!.length + Math.max(m[3]!.length, 1);
  const body = [m[4]!];
  let i = at + 1;
  for (; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) {
      // A blank line stays in the item only when indented text follows it.
      let j = i + 1;
      while (j < lines.length && !lines[j]!.trim()) j++;
      if (j >= lines.length || indentOf(lines[j]!) <= indent) break;
      body.push('');
    } else if (indentOf(line) > indent) body.push(line.slice(Math.min(indentOf(line), column)));
    else if (body.at(-1)!.trim() && !startsBlock(lines, i)) body.push(line);
    else break;
  }
  return { body, next: i };
}

function listItem(body: string[]): ListItem {
  const box = /^\[([ xX])\](?:\s+|$)/.exec(body[0]!);
  if (box) body[0] = body[0]!.slice(box[0].length);
  const inner = parse(body);
  const first = inner[0]?.kind === 'p' ? (inner.shift() as { text: string }).text : '';
  return { checked: box ? box[1] !== ' ' : undefined, text: first, blocks: inner };
}

function parse(lines: string[]): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    const h = HEADING.exec(line);
    const item = ITEM.exec(line);
    if (fence) {
      flush();
      const [, pad, mark] = fence;
      const close = new RegExp(`^\\s*${mark![0]}{${mark!.length},}\\s*$`);
      const code: string[] = [];
      for (i++; i < lines.length && !close.test(lines[i]!); i++)
        code.push(lines[i]!.slice(Math.min(indentOf(lines[i]!), pad!.length)));
      out.push({ kind: 'code', text: code.join('\n') });
      i++;
    } else if (!line.trim()) {
      flush();
      i++;
    } else if (h) {
      flush();
      out.push({ kind: 'h', level: h[1]!.length, text: h[2]! });
      i++;
    } else if (RULE.test(line)) {
      flush();
      out.push({ kind: 'hr' });
      i++;
    } else if (QUOTE.test(line)) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!); i++)
        quoted.push(lines[i]!.replace(QUOTE, ''));
      out.push({ kind: 'quote', blocks: parse(quoted) });
    } else if (startsTable(lines, i)) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) {
        const row = cells(lines[i]!);
        rows.push(head.map((_, c) => row[c] ?? ''));
      }
      out.push({ kind: 'table', head, rows });
    } else if (item) {
      flush();
      const kind = /\d/.test(item[2]!) ? 'ol' : 'ul';
      const { body, next } = itemLines(lines, i);
      i = next;
      const prev = out.at(-1);
      if (prev && prev.kind === kind) prev.items.push(listItem(body));
      else
        out.push({
          kind,
          start: kind === 'ol' ? parseInt(item[2]!, 10) : 1,
          items: [listItem(body)],
        });
    } else {
      para.push(line.trim());
      i++;
    }
  }
  flush();
  return out;
}

export const parseMarkdown = (src: string): Block[] =>
  parse(src.replace(/\r\n/g, '\n').split('\n'));

export interface Heading {
  id: string;
  level: number;
  text: string;
}

export const headingId = (prefix: string, index: number) => `${prefix}-h${index}`;

/** The section headings of a document in order; a heading inside a quote or a list is not one. */
export function headingsOf(src: string, prefix: string): Heading[] {
  return parseMarkdown(src).flatMap((b, i) =>
    b.kind === 'h'
      ? [{ id: headingId(prefix, i), level: b.level, text: b.text.replace(/`|\*\*/g, '') }]
      : [],
  );
}
