// Row-level security rules for synced tables (loaded automatically from src/rules.ts).
// Presets: 'authenticated' | 'owner' | 'owner:<col>' | 'admin' | 'none'
// Or pass a custom function: (ctx, row) => ctx.userId === row.owner_id
export default {
  notes: 'authenticated',
};
