import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button, RowId } from '../design/index.js';
import { keepsSingleKeys } from '../keys/bindings.js';
import { BackContext } from '../nav.js';
import { Markdown } from './Markdown.js';
import { headingsOf } from './markdown-parse.js';
import { splitMemory } from './memory-frontmatter.js';
import styles from './PlanReader.module.css';
import { LoadedBody, TEXT_BYTES, useLoaded, useRefreshOn, type ViewProps } from './use-view.js';

const PREFIX = 'plan';

/** Every piece of the document, in order: a plan is shown whole, however many reads it takes. */
async function readWhole({ api, project }: ViewProps, id: string) {
  let text = '';
  let offset: number | undefined;
  do {
    const r = await api.call('rfcs.show', { id, offset, maxBytes: TEXT_BYTES }, project);
    if (!r.ok) throw new Error(`${id} was not found`);
    text += r.text;
    offset = r.nextOffset ?? undefined;
  } while (offset !== undefined);
  return text;
}

/** Calls `onClose` on Escape, before the app's own back step takes the key. */
function useEscape(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.ctrlKey || e.metaKey || e.altKey || keepsSingleKeys(e.target)) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

/**
 * One plan as a document in the content area (AISDLC-1816), with an outline of its headings. The
 * content area is the only vertical scroll area; the arrow keys scroll it from the text.
 */
export function PlanReader(props: ViewProps & { id: string; title: string; onClose: () => void }) {
  const { api, project, id, title, onClose } = props;
  const version = useRefreshOn(api, project, ['board']);
  const loaded = useLoaded(() => readWhole(props, id), [api, project, id, version]);
  const [outline, setOutline] = useState(false);
  const text = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  useEscape(onClose);
  useLayoutEffect(() => text.current?.focus({ preventScroll: true }), []);
  // The reader has its own Back, so the frame shows no second link while it is open.
  const claim = useContext(BackContext)?.claim;
  useLayoutEffect(() => {
    claim?.(true);
    return () => claim?.(false);
  }, [claim]);
  const body = loaded.kind === 'ready' ? splitMemory(loaded.value).body : '';
  const headings = useMemo(() => headingsOf(body, PREFIX), [body]);
  const top = Math.min(...headings.map((h) => h.level));

  const goTo = (hid: string) => {
    setOutline(false);
    const el = document.getElementById(hid);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block: 'start' });
  };
  const contents = () => {
    // A folded outline has to be open before its entry can take focus.
    flushSync(() => setOutline(true));
    nav.current?.querySelector('button')?.focus();
  };

  return (
    <section className={styles.reader} aria-label={`Reading ${id}`}>
      <div className={styles.bar}>
        <Button variant="ghost" aria-keyshortcuts="Escape" onClick={onClose}>
          <span aria-hidden="true">← </span>Back
        </Button>
        {headings.length > 0 && (
          <Button variant="ghost" onClick={contents}>
            Contents
          </Button>
        )}
        <RowId>{id}</RowId>
        <span className={styles.title}>{title}</span>
      </div>
      <div className={styles.columns}>
        {headings.length > 0 && (
          <nav ref={nav} className={styles.outline} aria-label="Outline" data-open={outline}>
            <ul className={styles.entries}>
              {headings.map((h) => (
                <li key={h.id}>
                  <button
                    type="button"
                    data-nav
                    className={styles.entry}
                    data-depth={Math.min(h.level - top, 3)}
                    onClick={() => goTo(h.id)}
                  >
                    {h.text}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div
          ref={text}
          className={styles.text}
          role="region"
          aria-label={`Text of ${id}`}
          tabIndex={0}
        >
          <LoadedBody loaded={loaded} what={id}>
            {() =>
              body.trim() ? (
                <Markdown text={body} headingBase={1} idPrefix={PREFIX} />
              ) : (
                <p>This plan has no text.</p>
              )
            }
          </LoadedBody>
        </div>
      </div>
    </section>
  );
}
