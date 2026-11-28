import { defineRules } from '../../../dist/index.js';

export default defineRules({
  properties: { read: 'authenticated', write: 'owner', delete: 'owner' },
  units: { read: 'authenticated', write: 'authenticated', delete: 'owner' },
  rent_payments: { read: 'authenticated', write: 'authenticated', delete: 'admin' },
  maintenance_requests: { read: 'authenticated', write: 'authenticated', delete: 'owner' },
  ledger_entries: { read: 'authenticated', write: 'admin', delete: 'admin' },
});
