import { useMemo, type ReactNode } from 'react';
import { headingId, parseMarkdown, type Block } from './markdown-parse.js';
import { cx } from '../design/components/cx.js';
import styles from './Markdown.module.css';

/**
 * A Markdown subset for text from the repository: paragraphs, headings, lists (nested, with check
 * boxes), tables, block quotes, rules, fenced code, **bold** and `inline code`. Every piece becomes
 * a React text node, so raw HTML stays visible text; no link, image or frame is created from it.
 */

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  // The branches inside bold must stay disjoint (a code span, a backtick with no partner, any other
  // character), or a `**` without its closing pair backtracks exponentially.
  const re = /`([^`]+)`|\*\*((?:`[^`]*`|`(?![^`]*`)|[^*`])+)\*\*/g;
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
        <strong key={key}>{inline(m[2]!, key)}</strong>
      ),
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

interface Options {
  /** The element level of a `#` heading is this plus one, up to `h6`. */
  headingBase: number;
  /** Set to give the top headings an id and make them focusable. */
  idPrefix?: string;
}

function block(b: Block, key: string, opts: Options, id?: string): ReactNode {
  switch (b.kind) {
    case 'h': {
      const Tag = `h${Math.min(b.level + opts.headingBase, 6)}` as 'h2';
      return (
        <Tag
          key={key}
          id={id}
          tabIndex={id ? -1 : undefined}
          className={styles.heading}
          data-level={b.level}
        >
          {inline(b.text, key)}
        </Tag>
      );
    }
    case 'ul':
    case 'ol': {
      const Tag = b.kind;
      return (
        <Tag
          key={key}
          className={styles.list}
          start={b.kind === 'ol' && b.start !== 1 ? b.start : undefined}
        >
          {b.items.map((it, j) => (
            <li key={j} className={it.checked === undefined ? undefined : styles.task}>
              {it.checked !== undefined && (
                <input
                  type="checkbox"
                  className={styles.checkbox}
                  checked={it.checked}
                  disabled
                  readOnly
                  aria-label={it.checked ? 'Done' : 'Not done'}
                />
              )}
              {inline(it.text, `${key}-${j}`)}
              {it.blocks.map((c, k) => block(c, `${key}-${j}-${k}`, opts))}
            </li>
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
    case 'quote':
      return (
        <blockquote key={key} className={styles.quote}>
          {b.blocks.map((c, k) => block(c, `${key}-${k}`, opts))}
        </blockquote>
      );
    case 'table':
      return (
        // A wide table scrolls sideways in its own block, which the keyboard can reach.
        <div key={key} className={styles.tableScroll} role="region" aria-label="Table" tabIndex={0}>
          <table className={styles.table}>
            <thead>
              <tr>
                {b.head.map((c, j) => (
                  <th key={j}>{inline(c, `${key}-h${j}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((c, j) => (
                    <td key={j}>{inline(c, `${key}-${r}-${j}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'hr':
      return <hr key={key} className={styles.rule} />;
    default:
      return <p key={key}>{inline(b.text, key)}</p>;
  }
}

export function Markdown({
  text,
  headingBase = 2,
  idPrefix,
  wide,
}: {
  text: string;
  /** Fill the width of the pane instead of stopping at the reading measure. */
  wide?: boolean;
} & Partial<Options>) {
  const parsed = useMemo(() => parseMarkdown(text), [text]);
  return (
    <div className={cx(styles.markdown, wide && styles.wide)} data-testid="markdown">
      {parsed.map((b, i) =>
        block(
          b,
          `b${i}`,
          { headingBase, idPrefix },
          idPrefix && b.kind === 'h' ? headingId(idPrefix, i) : undefined,
        ),
      )}
    </div>
  );
}
