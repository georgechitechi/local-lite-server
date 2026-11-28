import { defineLens, defineLenses } from '../../../dist/index.js';

export default defineLenses({
  myProperties: defineLens({ table: 'properties' }),
  propertyUnits: defineLens<{ propertyId?: string }>({
    table: 'units',
    where: (_ctx, args) =>
      args.propertyId ? { property_id: args.propertyId } : {},
  }),
  propertyPayments: defineLens<{ propertyId?: string }>({
    table: 'rent_payments',
    where: (_ctx, args) =>
      args.propertyId ? { property_id: args.propertyId } : {},
  }),
  propertyMaintenance: defineLens<{ propertyId?: string }>({
    table: 'maintenance_requests',
    where: (_ctx, args) =>
      args.propertyId ? { property_id: args.propertyId } : {},
  }),
  propertyLedger: defineLens<{ propertyId?: string }>({
    table: 'ledger_entries',
    where: (_ctx, args) =>
      args.propertyId ? { property_id: args.propertyId } : {},
  }),
});
