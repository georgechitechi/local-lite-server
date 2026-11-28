import type { OutboxHandler } from '../../../dist/index.js';

const handlers: Record<string, OutboxHandler> = {
  'lease.signed': async (rec) => {
    console.log('[outbox] lease.signed ->', rec.payload);
  },
  'rent.paid': async (rec) => {
    console.log('[outbox] rent.paid receipt ->', rec.payload);
  },
  'maintenance.created': async (rec) => {
    console.log('[outbox] maintenance alert ->', rec.payload);
  },
};

export default handlers;
