# Property Management App (MySQL Example)

A complete **Property & Lease Management** app built on `local-lite-server` backed by **MySQL**, featuring:

- **Schema & RLS** (`src/schema.ts`, `src/rules.ts`): `properties`, `units`, `rent_payments`, `maintenance_requests`, `ledger_entries`
- **Sync Lenses** (`src/lenses.ts`): `myProperties`, `propertyUnits`, `propertyPayments`, `propertyMaintenance`, `propertyLedger`
- **Commands & Optimistic Locking** (`src/commands/property.ts`): `createProperty`, `addUnit`, `assignLease` (`UNIT_VERSION_CONFLICT` / `UNIT_ALREADY_OCCUPIED` 409 guards), `recordRent`, `createMaintenance`, `resolveMaintenance`
- **Transactional Financial Ledger Projections** (`src/projections.ts`): `rentLedger` and `leaseLedger`
- **Outbox & Crons** (`src/outbox.ts`, `src/crons.ts`): `lease.signed` / `rent.paid` / `maintenance.created` events + `flagOverdueMaintenance` cron
- **Web App + Management Console**:
  - Property Manager UI: `http://127.0.0.1:3000/app`
  - Admin Console: `http://127.0.0.1:3000/` (admin key: `prop-dev-admin-key`)

## Run with MySQL

Start a local MySQL instance (for example via Docker):

```bash
docker run -d --name lls-mysql -p 3306:3306 -e MYSQL_ALLOW_EMPTY_PASSWORD=yes mysql:8
```

Then from `examples/property-management`:

```bash
npm start
```

(`AUTO_MIGRATE=true` automatically creates the `property_mgmt` database and applies all tables on first boot.)
