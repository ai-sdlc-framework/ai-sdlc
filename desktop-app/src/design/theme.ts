/** The theme choice: follow the OS, or force one. */
export type ThemePreference = 'system' | 'light' | 'dark';

export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];
export const THEME_STORAGE_KEY = 'ai-sdlc.theme';

export function isThemePreference(v: unknown): v is ThemePreference {
  return v === 'system' || v === 'light' || v === 'dark';
}

/** Sets or clears `data-theme`; with no attribute the OS setting decides (tokens.css). */
export function applyTheme(
  preference: ThemePreference,
  target: HTMLElement = document.documentElement,
): void {
  if (preference === 'system') target.removeAttribute('data-theme');
  else target.setAttribute('data-theme', preference);
}

export function readStoredTheme(storage: Pick<Storage, 'getItem'> | undefined): ThemePreference {
  try {
    const v = storage?.getItem(THEME_STORAGE_KEY);
    return isThemePreference(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

export function storeTheme(
  storage: Pick<Storage, 'setItem'> | undefined,
  preference: ThemePreference,
): void {
  try {
    storage?.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // A webview without storage keeps the choice for the session only.
  }
}
