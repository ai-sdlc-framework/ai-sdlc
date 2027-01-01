import type { MenuEntry } from '../menu.js';
import { DecisionsView } from './DecisionsView.js';
import { ExtensionsView } from './ExtensionsView.js';
import { SessionsView, SettingsView, WorktreesView } from './ControlViews.js';
import { IssuesView } from './IssuesView.js';
import { KnowledgeView } from './KnowledgeView.js';
import { MemoriesView } from './MemoriesView.js';
import { ResourcesView } from './resources/ResourcesView.js';
import { RfcsView } from './RfcsView.js';
import { RunsView } from './RunsView.js';
import type { ViewProps } from './use-view.js';

/** The view of a menu entry. */
export function ProjectView({ entry, ...props }: ViewProps & { entry: MenuEntry }) {
  switch (entry) {
    case 'Decisions':
      return <DecisionsView {...props} />;
    case 'Plans':
      return <RfcsView {...props} />;
    case 'Tasks':
      return <IssuesView {...props} />;
    case 'Knowledge':
      return <KnowledgeView {...props} />;
    case 'Memories':
      return <MemoriesView {...props} />;
    case 'Sessions':
      return <SessionsView {...props} />;
    case 'Runs':
      return <RunsView {...props} />;
    case 'Worktrees':
      return <WorktreesView {...props} />;
    case 'Extensions':
      return <ExtensionsView {...props} />;
    case 'Settings':
      return <SettingsView {...props} />;
    case 'Resources':
      return <ResourcesView {...props} />;
    default:
      return <p>This view is not built yet.</p>;
  }
}
