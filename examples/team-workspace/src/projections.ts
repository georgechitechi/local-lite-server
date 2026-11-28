import { defineProjection, defineProjections } from '../../../dist/index.js';

export default defineProjections({
  taskAudit: defineProjection({
    on: 'tasks',
    handler: async ({ db }, change) => {
      const row = change.after ?? change.before;
      if (!row?.workspace_id) return;
      const summary =
        change.op === 'insert'
          ? `Created task "${row.title}"`
          : change.op === 'remove'
            ? `Deleted task ${change.rowId}`
            : `Updated task "${row.title}" (${row.status})`;
      await db.insert('activity_logs', {
        workspace_id: String(row.workspace_id),
        actor_id: String(row.owner_id ?? 'system'),
        action: `task.${change.op}`,
        target_id: change.rowId,
        summary,
        created_at: Date.now(),
      });
    },
  }),
  commentAudit: defineProjection({
    on: 'comments',
    handler: async ({ db }, change) => {
      const row = change.after;
      if (change.op !== 'insert' || !row?.workspace_id) return;
      await db.insert('activity_logs', {
        workspace_id: String(row.workspace_id),
        actor_id: String(row.author_id ?? 'system'),
        action: 'comment.added',
        target_id: String(row.task_id ?? change.rowId),
        summary: `Commented: "${String(row.body ?? '').slice(0, 60)}"`,
        created_at: Date.now(),
      });
    },
  }),
});
