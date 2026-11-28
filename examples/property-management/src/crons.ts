import { defineCron, defineCrons } from '../../../dist/index.js';

export default defineCrons({
  flagOverdueMaintenance: defineCron({
    schedule: '*/10 * * * *',
    handler: async ({ db }) => {
      const now = Date.now();
      const due = await db.query<{ id: string }>(
        "SELECT id FROM maintenance_requests WHERE deleted = 0 AND status != 'resolved' AND due_at IS NOT NULL AND due_at < ? AND is_overdue = 0",
        [now],
      );
      for (const row of due) {
        await db.execute(
          'UPDATE maintenance_requests SET is_overdue = 1, updated_at = ? WHERE id = ?',
          [now, row.id],
        );
      }
      if (due.length > 0) {
        console.log(`[cron] Flagged ${due.length} overdue maintenance ticket(s)`);
      }
    },
  }),
});
