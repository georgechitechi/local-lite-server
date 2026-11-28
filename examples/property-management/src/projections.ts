import { defineProjection, defineProjections } from '../../../dist/index.js';

export default defineProjections({
  rentLedger: defineProjection({
    on: 'rent_payments',
    handler: async ({ db }, change) => {
      const row = change.after;
      if (change.op !== 'insert' || !row?.property_id) return;
      await db.insert('ledger_entries', {
        property_id: String(row.property_id),
        unit_id: String(row.unit_id),
        kind: 'rent.paid',
        amount: Number(row.amount ?? 0),
        note: `Rent collected for ${row.month} (\$${row.amount})`,
        created_at: Date.now(),
      });
    },
  }),
  leaseLedger: defineProjection({
    on: 'units',
    handler: async ({ db }, change) => {
      const after = change.after;
      if (!after?.property_id) return;
      if (
        change.op === 'patch' &&
        change.before?.status !== after.status &&
        after.status === 'occupied'
      ) {
        await db.insert('ledger_entries', {
          property_id: String(after.property_id),
          unit_id: change.rowId,
          kind: 'lease.signed',
          amount: Number(after.monthly_rent ?? 0),
          note: `Unit ${after.unit_number} leased to ${after.tenant_name}`,
          created_at: Date.now(),
        });
      }
    },
  }),
});
