# Team Workspace (Full-Stack Example)

A complete local-first **Task & Team Workspace** app built on `local-lite-server` with SQLite, demonstrating:

- **Schema & RLS** (`src/schema.ts`, `src/rules.ts`): `workspaces`, `tasks`, `comments`, `activity_logs`
- **Sync Lenses** (`src/lenses.ts`): `myWorkspaces`, `workspaceTasks`, `taskComments`, `workspaceActivity`
- **Commands & Optimistic Concurrency** (`src/commands/workspace.ts`): `create`, `createTask`, `moveTask` (with `expectedVersion` `409` conflict guard), `addComment`, `deleteTask`
- **Transactional Projections & Outbox** (`src/projections.ts`, `src/outbox.ts`): automatic `activity_logs` audit trail + async notification outbox
- **Scheduled Jobs** (`src/crons.ts`): `flagOverdueTasks` running every 5 minutes (or on-demand via Dashboard)
- **Web App + Management Console**:
  - Team Workspace UI: `http://127.0.0.1:3000/app`
  - Management Dashboard: `http://127.0.0.1:3000/` (admin key: `workspace-dev-admin-key`)

## Run

From the repository root (after `npm run build`):

```bash
cd examples/team-workspace
npm start
```
