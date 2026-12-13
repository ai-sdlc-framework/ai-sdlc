import { useEffect, useState } from 'react';
import {
  THEME_PREFERENCES,
  applyTheme,
  isThemePreference,
  readStoredTheme,
  storeTheme,
  type ThemePreference,
} from '../theme.js';
import { Button } from './Button.js';
import { ChoiceMenu } from './Overlays.js';

const LABELS: Record<ThemePreference, string> = {
  system: 'Follow the system',
  light: 'Light',
  dark: 'Dark',
};

/** Chooses the theme: follow the OS (the default), or force light or dark. */
export function ThemeMenu() {
  const [theme, setTheme] = useState<ThemePreference>(() =>
    readStoredTheme(typeof localStorage === 'undefined' ? undefined : localStorage),
  );
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  return (
    <ChoiceMenu
      label="Theme"
      value={theme}
      choices={THEME_PREFERENCES.map((value) => ({ value, label: LABELS[value] }))}
      onValueChange={(v) => {
        if (!isThemePreference(v)) return;
        setTheme(v);
        storeTheme(typeof localStorage === 'undefined' ? undefined : localStorage, v);
      }}
      trigger={
        <Button variant="ghost" aria-label={`Theme: ${LABELS[theme]}`}>
          Theme
        </Button>
      }
    />
  );
}
