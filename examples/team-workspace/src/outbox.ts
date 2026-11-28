import type { OutboxHandler } from '../../../dist/index.js';

const handlers: Record<string, OutboxHandler> = {
  'task.created': async (record) => {
    console.log('[outbox] task.created ->', record.payload);
  },
  'task.moved': async (record) => {
    console.log('[outbox] task.moved ->', record.payload);
  },
  'comment.added': async (record) => {
    console.log('[outbox] comment.added ->', record.payload);
  },
};

export default handlers;
