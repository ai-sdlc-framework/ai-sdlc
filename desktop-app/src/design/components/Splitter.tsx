import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import styles from './Splitter.module.css';

/** How far one arrow key press moves the splitter, in rem. */
const STEP_REM = 1;
/** The width assumed for a container that cannot be measured. */
const UNMEASURED_REM = 90;

export interface SplitWidthOptions {
  /** Where this machine remembers the width. */
  storageKey: string;
  /** The custom property of the container that sets the width of the first pane. */
  property: string;
  /** All in rem, so the split follows the window zoom. */
  defaultRem: number;
  minRem: number;
  /** The smallest width the second pane keeps. */
  restRem: number;
}

const rootPx = (): number =>
  Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

function readWidth(key: string): number | null {
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function writeWidth(key: string, rem: number | null): void {
  try {
    if (rem === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(rem));
  } catch {
    // A full or blocked store only costs the persistence.
  }
}

/**
 * The width of the first pane of a two-pane view: dragged or stepped, clamped so neither pane goes
 * below its minimum, and remembered on this machine. Until the operator sets a width the container
 * carries no property and the stylesheet's default applies.
 */
export function useSplitWidth(options: SplitWidthOptions) {
  const { storageKey, property, defaultRem, minRem, restRem } = options;
  const [stored, setStored] = useState(() => readWidth(storageKey));
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const [containerRem, setContainerRem] = useState(0);
  const ref = useRef<HTMLElement | null>(null);

  const attach = useCallback((el: HTMLElement | null) => {
    ref.current = el;
    setContainer(el);
  }, []);

  useEffect(() => {
    if (!container) return;
    const measure = () => setContainerRem(container.getBoundingClientRect().width / rootPx());
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);

  const room = (containerRem || UNMEASURED_REM) - restRem;
  const maxRem = Math.max(minRem, room);
  const clamp = (rem: number) => Math.round(Math.min(maxRem, Math.max(minRem, rem)) * 100) / 100;
  const widthRem = clamp(stored ?? defaultRem);

  useEffect(() => {
    if (!container) return;
    if (stored === null) container.style.removeProperty(property);
    else container.style.setProperty(property, `${stored}rem`);
  }, [container, property, stored]);

  const set = (rem: number) => {
    const next = clamp(rem);
    writeWidth(storageKey, next);
    setStored(next);
  };

  return {
    ref: attach as (el: HTMLElement | null) => void,
    containerRef: ref as RefObject<HTMLElement | null>,
    widthRem,
    minRem,
    maxRem,
    /** False when the container leaves the width nothing to move between. */
    resizable: room > minRem,
    set,
    reset: () => {
      writeWidth(storageKey, null);
      setStored(null);
    },
  };
}

/**
 * The draggable border between two panes. Left and Right move it; a double click restores it. Where
 * the width cannot change it is only the empty space between the panes: no line, cursor or focus.
 */
export function Splitter({
  label,
  split,
}: {
  label: string;
  split: ReturnType<typeof useSplitWidth>;
}) {
  const dragging = useRef(false);
  // Reference pixels (at 100% zoom), so the reported values are whole numbers.
  const px = (rem: number) => Math.round(rem * 16);
  const drag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = split.containerRef.current;
    if (!dragging.current || !el) return;
    split.set((e.clientX - el.getBoundingClientRect().left) / rootPx());
  };
  const stop = () => {
    dragging.current = false;
  };
  if (!split.resizable) {
    return <div aria-hidden="true" data-splitter="fixed" className={styles.fixed} />;
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={px(split.widthRem)}
      aria-valuemin={px(split.minRem)}
      aria-valuemax={px(split.maxRem)}
      tabIndex={0}
      className={styles.splitter}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        dragging.current = true;
      }}
      onPointerMove={drag}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onDoubleClick={split.reset}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        split.set(split.widthRem + (e.key === 'ArrowLeft' ? -STEP_REM : STEP_REM));
      }}
    />
  );
}
