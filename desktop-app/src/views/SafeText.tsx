/**
 * Text from the repository (an RFC, a memory file, a decision) is untrusted. It is never given to
 * the page as markup: every line becomes a React text node, so a script tag, an inline handler or
 * an image address stays visible text. No anchor, image or frame is created from it, so a link
 * opens nothing by itself and no remote resource loads.
 */
export function SafeText({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: { heading: number; text: string }[] = [];
  for (const line of lines) {
    const m = /^(#{1,6})\s+(.*)$/.exec(line);
    blocks.push(m ? { heading: m[1]!.length, text: m[2]! } : { heading: 0, text: line });
  }
  return (
    <div data-testid="safe-text" style={{ whiteSpace: 'pre-wrap' }}>
      {blocks.map((b, i) =>
        b.heading > 0 ? (
          <strong key={i} style={{ display: 'block' }}>
            {b.text}
          </strong>
        ) : (
          <span key={i} style={{ display: 'block' }}>
            {b.text}
          </span>
        ),
      )}
    </div>
  );
}
