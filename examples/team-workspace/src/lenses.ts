import { defineLens, defineLenses } from '../../../dist/index.js';

export default defineLenses({
  myWorkspaces: defineLens({
    table: 'workspaces',
  }),
  workspaceTasks: defineLens<{ workspaceId?: string }>({
    table: 'tasks',
    where: (_ctx, args) =>
      args.workspaceId ? { workspace_id: args.workspaceId } : {},
  }),
  taskComments: defineLens<{ workspaceId?: string }>({
    table: 'comments',
    where: (_ctx, args) =>
      args.workspaceId ? { workspace_id: args.workspaceId } : {},
  }),
  workspaceActivity: defineLens<{ workspaceId?: string }>({
    table: 'activity_logs',
    where: (_ctx, args) =>
      args.workspaceId ? { workspace_id: args.workspaceId } : {},
  }),
});
