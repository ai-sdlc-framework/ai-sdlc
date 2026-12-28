import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from './Markdown.js';
import { parseMarkdown } from './markdown-parse.js';

const render = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

function timed<T>(run: () => T): { value: T; ms: number } {
  const start = performance.now();
  const value = run();
  return { value, ms: performance.now() - start };
}

describe('Markdown on unbalanced or hostile text', () => {
  it('reads an unclosed ** before many code spans without backtracking', () => {
    const { value, ms } = timed(() => render(`see ** then ${'`x` '.repeat(22)}`));
    expect(ms).toBeLessThan(1000);
    expect(value.match(/<code/g)).toHaveLength(22);
    expect(value).not.toContain('<strong');
  });

  it('keeps code spans and a lone backtick inside bold', () => {
    expect(render('**a `b*c` d**')).toMatch(/<strong>a <code[^>]*>b\*c<\/code> d<\/strong>/);
    expect(render('**a ` b**')).toContain('<strong>a ` b</strong>');
  });

  it('reads a table rule with a long run of spaces quickly', () => {
    const { value, ms } = timed(() => parseMarkdown(`a | b\n|-${' '.repeat(20000)}x`));
    expect(ms).toBeLessThan(1000);
    expect(value.map((b) => b.kind)).toEqual(['p']);
  });
});
