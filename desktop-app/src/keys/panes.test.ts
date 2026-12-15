import { afterEach, describe, expect, it } from 'vitest';
import { focusListRow } from './panes.js';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('focusListRow (Cmd+Escape out of the terminal)', () => {
  it('focuses the selected row, so focus leaves the terminal for the list', () => {
    document.body.innerHTML = `<div data-pane="list" tabindex="-1">
      <button data-nav id="a">a</button><button data-nav id="b" aria-pressed="true">b</button>
      <div><textarea id="term"></textarea></div></div>`;
    document.getElementById('term')!.focus();
    expect(focusListRow()).toBe(true);
    expect(document.activeElement?.id).toBe('b');
  });

  it('falls back to the first row, then to the pane, then to nothing', () => {
    document.body.innerHTML = `<div data-pane="list" tabindex="-1"><button data-nav id="a">a</button></div>`;
    focusListRow();
    expect(document.activeElement?.id).toBe('a');
    document.body.innerHTML = `<div data-pane="list" tabindex="-1" id="p"></div>`;
    focusListRow();
    expect(document.activeElement?.id).toBe('p');
    document.body.innerHTML = '';
    expect(focusListRow()).toBe(false);
  });
});
