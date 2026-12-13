import { useState } from 'react';
import { Button, Card, List, ListRow, RowId, RowMeta } from '../design/index.js';
import { SafeText } from './SafeText.js';
import {
  PAGE_SIZE,
  PagedBody,
  TEXT_BYTES,
  offsetCursor,
  offsetOf,
  usePaged,
  useRefreshOn,
  type ViewProps,
} from './use-view.js';

function MemoryText({ api, project, file }: ViewProps & { file: string }) {
  const version = useRefreshOn(api, project, ['orchestrator']);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'memory.show',
        { file, offset: offsetOf(cursor), maxBytes: TEXT_BYTES },
        project,
      );
      if (!r.ok) throw new Error(`${file} was not found`);
      return { items: [r.text], next: offsetCursor(r.nextOffset) };
    },
    [api, project, file, version],
  );
  return (
    <PagedBody paged={paged} what={file} empty="This memory file is empty.">
      {(parts) => <SafeText text={parts.join('')} />}
    </PagedBody>
  );
}

export function MemoriesView({ api, project }: ViewProps) {
  const version = useRefreshOn(api, project, ['orchestrator']);
  const [selected, setSelected] = useState<string | null>(null);
  const paged = usePaged(
    async (cursor) => {
      const r = await api.call(
        'memory.list',
        { offset: offsetOf(cursor), limit: PAGE_SIZE },
        project,
      );
      return { items: r.items, next: offsetCursor(r.nextOffset), total: r.total };
    },
    [api, project, version],
  );
  return (
    <div>
      <PagedBody paged={paged} what="memory files" empty="There are no memory files.">
        {(items) => (
          <List aria-label="Memory files">
            {items.map((m) => (
              <ListRow key={m.file} selected={selected === m.file}>
                <RowId>{m.name}</RowId>
                <RowMeta>[{m.type}]</RowMeta>
                <span>{m.description}</span>
                <Button variant="ghost" onClick={() => setSelected(m.file)}>
                  Read {m.file}
                </Button>
              </ListRow>
            ))}
          </List>
        )}
      </PagedBody>
      {selected !== null && (
        <Card aria-label={`Text of ${selected}`}>
          <MemoryText key={selected} api={api} project={project} file={selected} />
        </Card>
      )}
    </div>
  );
}
