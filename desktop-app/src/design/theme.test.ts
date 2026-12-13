import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  isThemePreference,
  readStoredTheme,
  storeTheme,
} from './theme.js';

describe('theme', () => {
  beforeEach(() => document.documentElement.removeAttribute('data-theme'));

  it('forces light or dark with data-theme and follows the OS with none', () => {
    applyTheme('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    applyTheme('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('applies to any element', () => {
    const el = document.createElement('div');
    applyTheme('dark', el);
    expect(el.dataset.theme).toBe('dark');
  });

  it('reads a stored choice, and falls back to the system on anything else', () => {
    expect(readStoredTheme({ getItem: () => 'dark' })).toBe('dark');
    expect(readStoredTheme({ getItem: () => 'purple' })).toBe('system');
    expect(readStoredTheme({ getItem: () => null })).toBe('system');
    expect(readStoredTheme(undefined)).toBe('system');
    expect(
      readStoredTheme({
        getItem: () => {
          throw new Error('denied');
        },
      }),
    ).toBe('system');
  });

  it('stores a choice, and survives a storage that refuses', () => {
    const setItem = vi.fn();
    storeTheme({ setItem }, 'light');
    expect(setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, 'light');
    expect(() =>
      storeTheme(
        {
          setItem: () => {
            throw new Error('full');
          },
        },
        'dark',
      ),
    ).not.toThrow();
    expect(() => storeTheme(undefined, 'dark')).not.toThrow();
  });

  it('recognises the three preferences', () => {
    expect(['system', 'light', 'dark'].every(isThemePreference)).toBe(true);
    expect(isThemePreference('blue')).toBe(false);
  });
});
