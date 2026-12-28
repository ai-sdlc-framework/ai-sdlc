import { useEffect, useRef, useState } from 'react';
import { KeyValueList, List, ListRow, RowMeta, Splitter, useSplitWidth } from '../design/index.js';
import { Markdown } from './Markdown.js';
import { splitMemory } from './memory-frontmatter.js';
import styles from './MemoriesView.module.css';
import {
  LoadedBody,
  PAGE_SIZE,
  PagedBody,
  TEXT_BYTES,
  offsetCursor,
  offsetOf,
  useLoaded,
  usePaged,
  useRefreshOn,
  type ViewProps,
} from './use-view.js';

/** The list pane's width in rem; the values match the stylesheet's default and limits. */
const SPLIT = {
  storageKey: 'ai-sdlc.split.memories',
  property: '--split-list',
  defaultRem: 22.5,
  minRem: 15,
  restRem: 28.5,
};

/** Every piece of the file, in order: a memory is shown whole, however many reads it takes. */
async function readWhole({ api, project }: ViewProps, file: string) {
  let text = '';
  let offset: number | undefined;
  do {
    const r = await api.call('memory.show', { file, offset, maxBytes: TEXT_BYTES }, project);
    if (!r.ok) throw new Error(`${file} was not found`);
    text += r.text;
    offset = r.nextOffset ?? undefined;
  } while (offset !== undefined);
  return text;
}

function MemoryText({ file, ...props }: ViewProps & { file: string }) {
  const version = useRefreshOn(props.api, props.project, ['orchestrator']);
  const loaded = useLoaded(() => readWhole(props, file), [props.api, props.project, file, version]);
  return (
    <LoadedBody loaded={loaded} what={file}>
      {(text) => {
        const { meta, body } = splitMemory(text);
        const name = meta.find((x) => x.key === 'name')?.value;
        const rows = [...meta.filter((x) => x.key !== 'name'), { key: 'file', value: file }];
        return (
          <article className={styles.text} aria-label={`Text of ${file}`}>
            <header>
              <h2 className={styles.title}>{name ?? file}</h2>
              <KeyValueList
                aria-label={`Metadata of ${file}`}
                items={rows.map((r, i) => ({ key: `${i}`, label: r.key, value: r.value }))}
              />
            </header>
            {body.trim() ? <Markdown text={body} /> : <p>This memory file has no text.</p>}
          </article>
        );
      }}
    </LoadedBody>
  );
}

export function MemoriesView(props: ViewProps) {
  const { api, project, focusId } = props;
  const version = useRefreshOn(api, project, ['orchestrator']);
  const [open, setOpen] = useState<string | null>(focusId ?? null);
  const split = useSplitWidth(SPLIT);
  const pane = useRef<HTMLElement | null>(null);
  // An item opened from elsewhere takes focus; Enter on a row of the list does not.
  const focused = useRef(false);
  const detail = (el: HTMLElement | null) => {
    pane.current = el;
    if (el && focusId && !focused.current) {
      focused.current = true;
      el.focus();
    }
  };
  useEffect(() => {
    if (pane.current) pane.current.scrollTop = 0;
  }, [open]);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'memory.list',
        { offset: offsetOf(cursor), limit: PAGE_SIZE },
        project,
      );
      return { items: r.items, next: offsetCursor(r.nextOffset), total: r.total };
    },
    [api, project],
    version,
  );
  const list = (
    <PagedBody paged={paged} what="memory files" empty="There are no memory files.">
      {(items) => (
        <List aria-label="Memory files">
          {items.map((m) => (
            <ListRow key={m.file} selected={open === m.file}>
              <button type="button" className={styles.row} data-nav onClick={() => setOpen(m.file)}>
                <span className={styles.name}>{m.name}</span>
                {m.type && <RowMeta>{m.type}</RowMeta>}
                <span className={styles.description}>{m.description}</span>
              </button>
            </ListRow>
          ))}
        </List>
      )}
    </PagedBody>
  );
  // With nothing to list and nothing to show, there is no second pane.
  if (open === null && paged.items.length === 0) return list;
  return (
    <div className={styles.split} ref={split.ref}>
      <section className={styles.left} aria-label="Memory list">
        {list}
      </section>
      <Splitter label="Width of the memory list" split={split} />
      {/* A focusable region, so the arrow keys scroll the text instead of moving rows. */}
      <section
        ref={detail}
        className={styles.right}
        role="region"
        aria-label="Memory detail"
        data-pane="detail"
        tabIndex={0}
      >
        {open ? (
          <MemoryText key={open} {...props} file={open} />
        ) : (
          <p className={styles.hint}>Select a memory. j k move, Enter opens.</p>
        )}
      </section>
    </div>
  );
}
