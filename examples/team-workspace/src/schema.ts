import { defineSchema } from '../../../dist/index.js';

export default defineSchema({
  workspaces: {
    id: 'string',
    name: 'string',
    slug: 'string',
    owner_id: 'string',
    created_at: 'number',
  },
  tasks: {
    id: 'string',
    workspace_id: 'string',
    title: 'string',
    description: 'string | null',
    status: 'string',
    priority: 'string',
    assignee_id: 'string | null',
    owner_id: 'string',
    version: 'number',
    due_at: 'number | null',
    is_overdue: 'boolean',
    created_at: 'number',
  },
  comments: {
    id: 'string',
    workspace_id: 'string',
    task_id: 'string',
    author_id: 'string',
    author_email: 'string | null',
    body: 'string',
    created_at: 'number',
  },
  activity_logs: {
    id: 'string',
    workspace_id: 'string',
    actor_id: 'string',
    action: 'string',
    target_id: 'string',
    summary: 'string',
    created_at: 'number',
  },
});
