import { defineRules } from '../../../dist/index.js';

export default defineRules({
  workspaces: {
    read: 'authenticated',
    write: 'owner',
    delete: 'owner',
  },
  tasks: {
    read: 'authenticated',
    write: 'authenticated',
    delete: 'owner',
  },
  comments: {
    read: 'authenticated',
    write: 'owner:author_id',
    delete: 'owner:author_id',
  },
  activity_logs: {
    read: 'authenticated',
    write: 'admin',
    delete: 'admin',
  },
});
