import {
  CommandError,
  CommandRejection,
  defineCommand,
} from '../../../../dist/index.js';

export const create = defineCommand<{ name: string }>({
  handler: async ({ db, auth }, args) => {
    const name = String(args.name ?? '').trim();
    if (!name) throw new CommandError('Workspace name is required.', 400);
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'workspace';
    const ownerId = auth.userId ?? 'admin';
    const row = await db.insert('workspaces', {
      name,
      slug,
      owner_id: ownerId,
      created_at: Date.now(),
    });
    return { id: row.id, name, slug };
  },
});

export const createTask = defineCommand<{
  workspaceId: string;
  title: string;
  description?: string;
  priority?: 'low' | 'medium' | 'high';
  dueAt?: number | null;
}>({
  handler: async ({ db, auth, emit }, args) => {
    const title = String(args.title ?? '').trim();
    const workspaceId = String(args.workspaceId ?? '').trim();
    if (!workspaceId) throw new CommandError('workspaceId is required.', 400);
    if (!title) throw new CommandError('Task title is required.', 400);
    const ws = await db.get('workspaces', workspaceId);
    if (!ws) throw new CommandError('Workspace not found.', 404);

    const ownerId = auth.userId ?? 'admin';
    const row = await db.insert('tasks', {
      workspace_id: workspaceId,
      title,
      description: args.description ? String(args.description) : null,
      status: 'todo',
      priority: args.priority ?? 'medium',
      assignee_id: ownerId,
      owner_id: ownerId,
      version: 1,
      due_at: args.dueAt ?? null,
      is_overdue: false,
      created_at: Date.now(),
    });
    emit('task.created', { workspaceId, taskId: row.id, title, actorId: ownerId });
    return { id: row.id, version: 1 };
  },
});

export const moveTask = defineCommand<{
  id: string;
  status: 'todo' | 'in_progress' | 'done';
  expectedVersion?: number;
}>({
  handler: async ({ db, auth, emit }, args) => {
    const task = await db.get('tasks', String(args.id ?? ''));
    if (!task) throw new CommandError('Task not found.', 404);

    const currentVersion = Number(task.version ?? 1);
    if (
      args.expectedVersion !== undefined &&
      Number(args.expectedVersion) !== currentVersion
    ) {
      throw new CommandRejection(
        'VERSION_CONFLICT',
        `Task was modified by someone else (expected v${args.expectedVersion}, found v${currentVersion}).`,
        { currentVersion, currentStatus: task.status },
      );
    }

    const nextVersion = currentVersion + 1;
    await db.patch('tasks', String(task.id), {
      status: args.status,
      version: nextVersion,
      is_overdue: args.status === 'done' ? false : task.is_overdue,
    });
    emit('task.moved', {
      workspaceId: task.workspace_id,
      taskId: task.id,
      from: task.status,
      to: args.status,
      actorId: auth.userId ?? 'admin',
    });
    return { id: task.id, status: args.status, version: nextVersion };
  },
});

export const addComment = defineCommand<{
  taskId: string;
  body: string;
  authorEmail?: string;
}>({
  handler: async ({ db, auth, emit }, args) => {
    const text = String(args.body ?? '').trim();
    if (!text) throw new CommandError('Comment body is required.', 400);
    const task = await db.get('tasks', String(args.taskId ?? ''));
    if (!task) throw new CommandError('Task not found.', 404);

    const authorId = auth.userId ?? 'admin';
    const row = await db.insert('comments', {
      workspace_id: task.workspace_id,
      task_id: task.id,
      author_id: authorId,
      author_email: args.authorEmail ?? null,
      body: text,
      created_at: Date.now(),
    });
    emit('comment.added', {
      workspaceId: task.workspace_id,
      taskId: task.id,
      commentId: row.id,
      actorId: authorId,
    });
    return { id: row.id };
  },
});

export const deleteTask = defineCommand<{ id: string }>({
  handler: async ({ db }, args) => {
    await db.remove('tasks', String(args.id ?? ''));
    return { removed: true };
  },
});
