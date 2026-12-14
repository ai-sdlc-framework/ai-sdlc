import { describe, expect, it } from 'vitest';
import {
  BINDINGS,
  ariaKeys,
  bindingById,
  duplicateKey,
  keepsSingleKeys,
  keyLabel,
  matchBinding,
  yieldsToScrollRegion,
  type Binding,
} from './bindings.js';

const ev = (
  key: string,
  mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {},
) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});

describe('binding table', () => {
  it('has no duplicate key within one scope, and the check finds one', () => {
    expect(duplicateKey()).toBeNull();
    const twin: Binding = { ...bindingById('help'), id: 'twin' };
    expect(duplicateKey([...BINDINGS, twin])?.map((b) => b.id)).toEqual(['help', 'twin']);
  });

  it('binds no bare Escape, Alt+letter or letter Cmd shortcut but the palette (AISDLC-1604)', () => {
    for (const b of BINDINGS) {
      if (b.scope === 'single' && b.key === 'Escape') expect(b.id).toBe('back');
      if (b.scope === 'cmd')
        expect(['k', 'b'].includes(b.key) || !/^[a-z]$/i.test(b.key)).toBe(true);
    }
    expect(matchBinding(ev('k', { ctrlKey: true }), true)).toBeUndefined();
    expect(matchBinding(ev('k', { metaKey: true }), false)).toBeUndefined();
    expect(matchBinding(ev('j', { ctrlKey: true }), false)).toBeUndefined();
    expect(matchBinding(ev('k', { metaKey: true }), true)?.id).toBe('palette');
    expect(matchBinding(ev('j', { altKey: true }), false)).toBeUndefined();
    expect(matchBinding(ev('Escape'), false)?.id).toBe('back');
    expect(matchBinding(ev('b', { metaKey: true }), true)?.id).toBe('rail');
  });

  it('keeps every single-key binding from firing while focus is in a field', () => {
    const input = document.createElement('input');
    const area = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const terminal = document.createElement('div');
    terminal.dataset.terminal = '';
    const inner = document.createElement('span');
    terminal.append(inner);
    document.body.append(input, area, select, editable, terminal);
    for (const b of BINDINGS.filter((x) => x.scope === 'single')) {
      const hit = matchBinding(ev(b.key), false);
      expect(hit?.id).toBe(b.id);
      for (const el of [input, area, select, editable, inner])
        expect(keepsSingleKeys(el)).toBe(true);
    }
    const button = document.createElement('button');
    document.body.append(button);
    expect(keepsSingleKeys(button)).toBe(false);
    expect(keepsSingleKeys(null)).toBe(false);
    document.body.innerHTML = '';
  });

  it('reads Cmd on macOS and Ctrl elsewhere, and accepts + for zoom in', () => {
    expect(matchBinding(ev('=', { metaKey: true }), true)?.id).toBe('zoom-in');
    expect(matchBinding(ev('+', { ctrlKey: true }), false)?.id).toBe('zoom-in');
    expect(matchBinding(ev('=', { ctrlKey: true }), true)).toBeUndefined();
    expect(matchBinding(ev('1', { ctrlKey: true, altKey: true }), false)).toBeUndefined();
    expect(matchBinding(ev('Escape', { ctrlKey: true }), false)?.id).toBe('leave-terminal');
  });

  it('writes labels and aria-keyshortcuts for both platforms', () => {
    const b = bindingById('project-1');
    expect(keyLabel(b, true)).toBe('⌘1');
    expect(keyLabel(b, false)).toBe('Ctrl+1');
    expect(ariaKeys(b, true)).toBe('Meta+1');
    expect(ariaKeys(b, false)).toBe('Control+1');
    expect(keyLabel(bindingById('row-next-down'))).toBe('Down');
    expect(ariaKeys(bindingById('row-next-j'))).toBe('j');
    expect(() => bindingById('nope')).toThrow();
  });
});

describe('yieldsToScrollRegion', () => {
  it('lets a focused scroll region keep the scroll keys', () => {
    const region = document.createElement('div');
    region.setAttribute('role', 'region');
    region.tabIndex = 0;
    const inner = document.createElement('span');
    region.append(inner);
    expect(yieldsToScrollRegion('ArrowDown', region)).toBe(true);
    expect(yieldsToScrollRegion('End', inner)).toBe(true);
    expect(yieldsToScrollRegion('j', region)).toBe(false);
    expect(yieldsToScrollRegion('ArrowDown', document.createElement('button'))).toBe(false);
    expect(yieldsToScrollRegion('ArrowDown', null)).toBe(false);
  });
});
