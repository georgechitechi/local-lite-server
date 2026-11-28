import { defineCron, defineCrons } from '../../../dist/index.js';

export default defineCrons({
  flagOverdueTasks: defineCron({
    schedule: '*/5 * * * *',
    handler: async ({ db }) => {
      const now = Date.now();
      const due = await db.query<{ id: string }>(
        "SELECT id FROM tasks WHERE deleted = 0 AND status != 'done' AND due_at IS NOT NULL AND due_at < ? AND is_overdue = 0",
        [now],
      );
      for (const row of due) {
        await db.execute(
          'UPDATE tasks SET is_overdue = 1, updated_at = ? WHERE id = ?',
          [now, row.id],
        );
      }
      if (due.length > 0) {
        console.log(`[cron] Flagged ${due.length} overdue task(s)`);
      }
    },
  }),
});
