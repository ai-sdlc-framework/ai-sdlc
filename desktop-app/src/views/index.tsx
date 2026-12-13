import type { MenuEntry } from '../menu.js';
import { DecisionsView } from './DecisionsView.js';
import { IssuesView } from './IssuesView.js';
import { KnowledgeView } from './KnowledgeView.js';
import { MemoriesView } from './MemoriesView.js';
import { RfcsView } from './RfcsView.js';
import type { ViewProps } from './use-view.js';

/** The view of a menu entry; the entries of AISDLC-1564 have none yet. */
export function ProjectView({ entry, ...props }: ViewProps & { entry: MenuEntry }) {
  switch (entry) {
    case 'Decisions':
      return <DecisionsView {...props} />;
    case 'RFCs and features':
      return <RfcsView {...props} />;
    case 'Issues':
      return <IssuesView {...props} />;
    case 'Knowledge':
      return <KnowledgeView {...props} />;
    case 'Memories':
      return <MemoriesView {...props} />;
    default:
      return <p>This view is not built yet.</p>;
  }
}
