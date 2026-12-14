import { CodeBlock } from '../design/index.js';
import styles from './SafeText.module.css';

/**
 * Text from the repository (an RFC, a memory file, a decision) is untrusted. It is never given to
 * the page as markup: every line becomes a React text node, so a script tag, an inline handler or
 * an image address stays visible text. No anchor, image or frame is created from it, so a link
 * opens nothing by itself and no remote resource loads.
 */
export function SafeText({ text, label = 'Text' }: { text: string; label?: string }) {
  const lines = text.split('\n');
  const blocks: { heading: number; text: string }[] = [];
  for (const line of lines) {
    const m = /^(#{1,6})\s+(.*)$/.exec(line);
    blocks.push(m ? { heading: m[1]!.length, text: m[2]! } : { heading: 0, text: line });
  }
  // A short string is row text: no box, no scroll region. Only a document gets the bordered block.
  if (blocks.length === 1 && blocks[0]!.heading === 0) {
    return (
      <span data-testid="safe-text" className={styles.short}>
        {blocks[0]!.text}
      </span>
    );
  }
  return (
    <CodeBlock as="div" data-testid="safe-text" aria-label={label} className={styles.document}>
      {blocks.map((b, i) =>
        b.heading > 0 ? (
          <strong key={i} className={styles.heading}>
            {b.text}
          </strong>
        ) : (
          <span key={i} className={styles.line}>
            {b.text}
          </span>
        ),
      )}
    </CodeBlock>
  );
}
