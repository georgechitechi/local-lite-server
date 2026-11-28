import {
  CommandError,
  CommandRejection,
  defineCommand,
} from '../../../../dist/index.js';

export const createProperty = defineCommand<{ name: string; address: string }>({
  handler: async ({ db, auth }, args) => {
    const name = String(args.name ?? '').trim();
    const address = String(args.address ?? '').trim();
    if (!name || !address) {
      throw new CommandError('Property name and address are required.', 400);
    }
    const row = await db.insert('properties', {
      name,
      address,
      owner_id: auth.userId ?? 'admin',
      created_at: Date.now(),
    });
    return { id: row.id, name, address };
  },
});

export const addUnit = defineCommand<{
  propertyId: string;
  unitNumber: string;
  monthlyRent: number;
}>({
  handler: async ({ db, auth }, args) => {
    const propertyId = String(args.propertyId ?? '').trim();
    const unitNumber = String(args.unitNumber ?? '').trim();
    const monthlyRent = Number(args.monthlyRent ?? 0);
    if (!propertyId || !unitNumber || monthlyRent <= 0) {
      throw new CommandError('propertyId, unitNumber, and positive monthlyRent are required.', 400);
    }
    const prop = await db.get('properties', propertyId);
    if (!prop) throw new CommandError('Property not found.', 404);

    const row = await db.insert('units', {
      property_id: propertyId,
      unit_number: unitNumber,
      monthly_rent: monthlyRent,
      status: 'vacant',
      tenant_name: null,
      tenant_email: null,
      lease_end_at: null,
      version: 1,
      owner_id: auth.userId ?? 'admin',
      created_at: Date.now(),
    });
    return { id: row.id, version: 1 };
  },
});

export const assignLease = defineCommand<{
  unitId: string;
  tenantName: string;
  tenantEmail?: string;
  months?: number;
  expectedVersion?: number;
}>({
  handler: async ({ db, emit }, args) => {
    const tenantName = String(args.tenantName ?? '').trim();
    if (!tenantName) throw new CommandError('tenantName is required.', 400);
    const unit = await db.get('units', String(args.unitId ?? ''));
    if (!unit) throw new CommandError('Unit not found.', 404);

    const currentVersion = Number(unit.version ?? 1);
    if (
      args.expectedVersion !== undefined &&
      Number(args.expectedVersion) !== currentVersion
    ) {
      throw new CommandRejection(
        'UNIT_VERSION_CONFLICT',
        `Unit ${unit.unit_number} changed concurrently (expected v${args.expectedVersion}, found v${currentVersion}).`,
        { currentVersion, status: unit.status },
      );
    }
    if (unit.status === 'occupied') {
      throw new CommandRejection(
        'UNIT_ALREADY_OCCUPIED',
        `Unit ${unit.unit_number} is already leased to ${unit.tenant_name}.`,
      );
    }

    const months = Math.max(1, Number(args.months ?? 12));
    const nextVersion = currentVersion + 1;
    await db.patch('units', String(unit.id), {
      status: 'occupied',
      tenant_name: tenantName,
      tenant_email: args.tenantEmail ?? null,
      lease_end_at: Date.now() + months * 30 * 86_400_000,
      version: nextVersion,
    });
    emit('lease.signed', {
      propertyId: unit.property_id,
      unitId: unit.id,
      unitNumber: unit.unit_number,
      tenantName,
    });
    return { id: unit.id, status: 'occupied', version: nextVersion };
  },
});

export const recordRent = defineCommand<{
  unitId: string;
  month: string;
  amount?: number;
}>({
  handler: async ({ db, auth, emit }, args) => {
    const unit = await db.get('units', String(args.unitId ?? ''));
    if (!unit) throw new CommandError('Unit not found.', 404);
    const amount = Number(args.amount ?? unit.monthly_rent);
    const month = String(args.month ?? '').trim() || new Date().toISOString().slice(0, 7);

    const row = await db.insert('rent_payments', {
      property_id: unit.property_id,
      unit_id: unit.id,
      amount,
      month,
      status: 'paid',
      paid_at: Date.now(),
      owner_id: auth.userId ?? 'admin',
      created_at: Date.now(),
    });
    emit('rent.paid', {
      propertyId: unit.property_id,
      unitId: unit.id,
      unitNumber: unit.unit_number,
      amount,
      month,
    });
    return { id: row.id, amount, month };
  },
});

export const createMaintenance = defineCommand<{
  unitId: string;
  title: string;
  priority?: 'low' | 'medium' | 'urgent';
  dueAt?: number | null;
}>({
  handler: async ({ db, auth, emit }, args) => {
    const title = String(args.title ?? '').trim();
    if (!title) throw new CommandError('Maintenance title is required.', 400);
    const unit = await db.get('units', String(args.unitId ?? ''));
    if (!unit) throw new CommandError('Unit not found.', 404);

    const row = await db.insert('maintenance_requests', {
      property_id: unit.property_id,
      unit_id: unit.id,
      title,
      priority: args.priority ?? 'medium',
      status: 'open',
      reported_by: unit.tenant_name ?? (auth.userId ?? 'manager'),
      is_overdue: false,
      due_at: args.dueAt ?? Date.now() + 7 * 86_400_000,
      owner_id: auth.userId ?? 'admin',
      created_at: Date.now(),
    });
    emit('maintenance.created', {
      propertyId: unit.property_id,
      unitId: unit.id,
      requestId: row.id,
      title,
      priority: args.priority ?? 'medium',
    });
    return { id: row.id };
  },
});

export const resolveMaintenance = defineCommand<{ id: string }>({
  handler: async ({ db }, args) => {
    const req = await db.get('maintenance_requests', String(args.id ?? ''));
    if (!req) throw new CommandError('Maintenance request not found.', 404);
    await db.patch('maintenance_requests', String(req.id), {
      status: 'resolved',
      is_overdue: false,
    });
    return { id: req.id, status: 'resolved' };
  },
});
