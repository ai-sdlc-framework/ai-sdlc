import type { ReactNode } from 'react';
import styles from './TaskDetail.module.css';

/**
 * A small Markdown subset for text from the repository: paragraphs, lists, `###` headings, fenced
 * code, **bold** and `inline code`. Every piece becomes a React text node, so raw HTML stays
 * visible text; no link, image or frame is created from it.
 */

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyBase}-${n++}`;
    out.push(
      m[1] !== undefined ? (
        <code key={key} className={styles.code}>
          {m[1]}
        </code>
      ) : (
        <strong key={key}>{m[2]}</strong>
      ),
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block =
  | { kind: 'p'; text: string }
  | { kind: 'h'; level: number; text: string }
  | { kind: 'ul' | 'ol'; items: string[] }
  | { kind: 'code'; text: string };

function blocks(src: string): Block[] {
  const out: Block[] = [];
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*```/.test(line)) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i]!)) code.push(lines[i]!);
      out.push({ kind: 'code', text: code.join('\n') });
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    const li = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (!line.trim()) flush();
    else if (h) {
      flush();
      out.push({ kind: 'h', level: h[1]!.length, text: h[2]! });
    } else if (li) {
      flush();
      const kind = /\d/.test(li[1]!) ? 'ol' : 'ul';
      const prev = out.at(-1);
      if (prev && prev.kind === kind) prev.items.push(li[2]!);
      else out.push({ kind, items: [li[2]!] });
    } else if (/^\s+\S/.test(line) && !para.length && /^(ul|ol)$/.test(out.at(-1)?.kind ?? '')) {
      const prev = out.at(-1) as { items: string[] };
      prev.items[prev.items.length - 1] += ` ${line.trim()}`;
    } else para.push(line.trim());
  }
  flush();
  return out;
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className={styles.markdown} data-testid="markdown">
      {blocks(text).map((b, i) => {
        const key = `b${i}`;
        switch (b.kind) {
          case 'h':
            return (
              <p
                key={key}
                role="heading"
                // Below the title of the pane that holds the text.
                aria-level={Math.min(b.level + 2, 6)}
                className={styles.subheading}
              >
                {inline(b.text, key)}
              </p>
            );
          case 'ul':
          case 'ol': {
            const Tag = b.kind;
            return (
              <Tag key={key} className={styles.mdList}>
                {b.items.map((it, j) => (
                  <li key={j}>{inline(it, `${key}-${j}`)}</li>
                ))}
              </Tag>
            );
          }
          case 'code':
            return (
              <pre key={key} className={styles.pre}>
                {b.text}
              </pre>
            );
          default:
            return <p key={key}>{inline(b.text, key)}</p>;
        }
      })}
    </div>
  );
}
