/**
 * Window zoom (AISDLC-1603). The page scales by its root font size: every length of the design is
 * in rem, so the whole window scales and the layout width in CSS pixels shrinks with it. A
 * stacking breakpoint measured in CSS pixels therefore serves every zoom level.
 */
export const ZOOM_LEVELS = [70, 80, 90, 100, 110, 125, 150, 175, 200] as const;
export const DEFAULT_ZOOM = 100;
export const ZOOM_KEY = 'ai-sdlc.zoom';
/** The browser's root font size at 100%, in pixels. */
const BASE_PX = 16;

export type ZoomStep = 'in' | 'out' | 'reset';

export const nearestLevel = (percent: number): number =>
  ZOOM_LEVELS.reduce((best, l) => (Math.abs(l - percent) < Math.abs(best - percent) ? l : best));

/** The level that follows `level` for a step; it stays at 70 and 200. */
export function stepZoom(level: number, step: ZoomStep): number {
  if (step === 'reset') return DEFAULT_ZOOM;
  const i = ZOOM_LEVELS.indexOf(nearestLevel(level) as (typeof ZOOM_LEVELS)[number]);
  const next = Math.min(ZOOM_LEVELS.length - 1, Math.max(0, i + (step === 'in' ? 1 : -1)));
  return ZOOM_LEVELS[next]!;
}

export function readZoom(storage: Pick<Storage, 'getItem'> | null = safeStorage()): number {
  const raw = Number(storage?.getItem(ZOOM_KEY));
  return Number.isFinite(raw) && raw > 0 ? nearestLevel(raw) : DEFAULT_ZOOM;
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

let level = DEFAULT_ZOOM;
const listeners = new Set<() => void>();

/** Applies `percent` to the page and remembers it for the next launch. */
export function applyZoom(percent: number, root: HTMLElement = document.documentElement): void {
  level = nearestLevel(percent);
  root.style.fontSize = `${(BASE_PX * level) / 100}px`;
  try {
    safeStorage()?.setItem(ZOOM_KEY, String(level));
  } catch {
    // A full or blocked store only costs the persistence.
  }
  for (const l of listeners) l();
}

/** Restores the stored level at launch. */
export function restoreZoom(root: HTMLElement = document.documentElement): number {
  applyZoom(readZoom(), root);
  return level;
}

export const currentZoom = (): number => level;

export function zoomBy(step: ZoomStep): number {
  applyZoom(stepZoom(level, step));
  return level;
}

export function subscribeZoom(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** The layout width in CSS pixels at the current zoom: what a stacking breakpoint compares. */
export const cssWidth = (): number => window.innerWidth / (level / 100);

/** The window name of the event the native menu sends (see `src-tauri/src/lib.rs`). */
export const ZOOM_EVENT = 'ai-sdlc-zoom';

/** True inside the Tauri shell, where the native menu owns the zoom accelerators. */
export const hasNativeMenu = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
