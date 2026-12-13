import { useState } from 'react';
import { SafeText } from './SafeText.js';
import {
  PAGE_SIZE,
  PagedBody,
  TEXT_BYTES,
  offsetCursor,
  offsetOf,
  useRefreshOn,
  usePaged,
  type ViewProps,
} from './use-view.js';

/** The text of one RFC, a range at a time. */
function RfcText({ api, project, id }: ViewProps & { id: string }) {
  const version = useRefreshOn(api, project, ['board']);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'rfcs.show',
        { id, offset: offsetOf(cursor), maxBytes: TEXT_BYTES },
        project,
      );
      if (!r.ok) throw new Error(`${id} was not found`);
      return { items: [r.text], next: offsetCursor(r.nextOffset) };
    },
    [api, project, id, version],
  );
  return (
    <PagedBody paged={paged} what={id} empty="This RFC has no text.">
      {(parts) => <SafeText text={parts.join('')} />}
    </PagedBody>
  );
}

export function RfcsView({ api, project }: ViewProps) {
  const version = useRefreshOn(api, project, ['board']);
  const [selected, setSelected] = useState<string | null>(null);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'rfcs.list',
        { offset: offsetOf(cursor), limit: PAGE_SIZE },
        project,
      );
      return { items: r.items, next: offsetCursor(r.nextOffset), total: r.total };
    },
    [api, project, version],
  );
  return (
    <div>
      <PagedBody paged={paged} what="RFCs" empty="There are no RFCs.">
        {(items) => (
          <ul aria-label="RFCs">
            {items.map((r) => (
              <li key={r.id}>
                <strong>{r.id}</strong> {r.title} [{r.lifecycle}], {r.openQuestions} open{' '}
                {r.openQuestions === 1 ? 'question' : 'questions'}{' '}
                <button type="button" onClick={() => setSelected(r.id)}>
                  Read {r.id}
                </button>
              </li>
            ))}
          </ul>
        )}
      </PagedBody>
      {selected !== null && (
        <article aria-label={`Text of ${selected}`}>
          <RfcText key={selected} api={api} project={project} id={selected} />
        </article>
      )}
    </div>
  );
}
