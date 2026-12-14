import { useState } from 'react';
import { Button, List, ListRow, RowId, StateBadge } from '../design/index.js';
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

/** The template is not an RFC. */
const isTemplate = (id: string, title: string) => /^RFC-NNNN\b/i.test(`${id} ${title}`.trim());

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
    [api, project, id],
    version,
  );
  return (
    <PagedBody paged={paged} what={id} empty="This RFC has no text.">
      {(parts) => <SafeText text={parts.join('')} label={`Text of ${id}`} />}
    </PagedBody>
  );
}

export function RfcsView({ api, project, focusId }: ViewProps) {
  const version = useRefreshOn(api, project, ['board']);
  const [open, setOpen] = useState<string | null>(focusId ?? null);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'rfcs.list',
        { offset: offsetOf(cursor), limit: PAGE_SIZE },
        project,
      );
      return {
        items: r.items.filter((x) => !isTemplate(x.id, x.title)),
        next: offsetCursor(r.nextOffset),
        total: r.total,
      };
    },
    [api, project],
    version,
  );
  return (
    <PagedBody paged={paged} what="RFCs" empty="There are no RFCs.">
      {(items) => (
        <List aria-label="RFCs">
          {items.map((r) => (
            <ListRow
              key={r.id}
              selected={open === r.id}
              detail={open === r.id && <RfcText api={api} project={project} id={r.id} />}
            >
              <RowId>{r.id}</RowId> <span>{r.title}</span> <StateBadge word={r.lifecycle} />
              <span className="visually-hidden">, </span>
              <span>
                {r.openQuestions} open {r.openQuestions === 1 ? 'question' : 'questions'}
              </span>
              <Button
                variant="ghost"
                data-nav
                aria-expanded={open === r.id}
                onClick={() => setOpen(open === r.id ? null : r.id)}
              >
                {open === r.id ? 'Hide' : 'Read'} {r.id}
              </Button>
            </ListRow>
          ))}
        </List>
      )}
    </PagedBody>
  );
}
