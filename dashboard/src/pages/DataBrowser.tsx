import { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Database,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { apiFetch, useDashboardData, type StatsPayload } from '../api';
import {
  type DashboardConfig,
  dashboardConfig,
  filterDataBrowserTables,
  isDataBrowserColumnExcluded,
} from '../config';
import { type ForeignKeyOption, useForeignKeyOptions } from '../foreignKeys';
import { ActionMenu } from '../components/ActionMenu';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable, type Column } from '../components/DataTable';
import { PageCard } from '../components/PageCard';
import { SlideOver } from '../components/SlideOver';

function formatCell(val: unknown, typeHint?: string) {
  if (val === null || val === undefined) {
    return <span className="text-[#8a9bb5]/60">—</span>;
  }
  if (typeHint?.includes('boolean') || typeof val === 'boolean') {
    const truthy = Boolean(val);
    return (
      <span
        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${
          truthy
            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
            : 'border-[#1f2b40] bg-[#0c121e] text-[#8a9bb5]'
        }`}
      >
        {truthy ? 'true' : 'false'}
      </span>
    );
  }
  if (typeof val === 'number') {
    return <span className="font-mono text-xs tabular-nums">{val}</span>;
  }
  if (typeof val === 'object') {
    const str = JSON.stringify(val);
    return (
      <span className="block max-w-[220px] truncate font-mono text-xs text-[#8a9bb5]" title={str}>
        {str}
      </span>
    );
  }
  const str = String(val);
  return (
    <span className="block max-w-[240px] truncate text-xs" title={str}>
      {str}
    </span>
  );
}

function RowEditor({
  fields,
  mode,
  setMode,
  formData,
  setFormData,
  jsonText,
  setJsonText,
  refTablesByCol,
  optionsByTable,
  loadingByTable,
}: {
  fields: Record<string, string>;
  mode: 'form' | 'json';
  setMode: (m: 'form' | 'json') => void;
  formData: Record<string, any>;
  setFormData: (next: Record<string, any>) => void;
  jsonText: string;
  setJsonText: (s: string) => void;
  refTablesByCol: Record<string, string>;
  optionsByTable: Record<string, ForeignKeyOption[]>;
  loadingByTable: Record<string, boolean>;
}) {
  const editableCols = Object.entries(fields).filter(
    ([col]) => col !== 'id' && col !== 'updated_at' && col !== 'deleted',
  );

  const switchMode = (next: 'form' | 'json') => {
    if (next === mode) return;
    if (next === 'json') {
      setJsonText(JSON.stringify(formData, null, 2));
    } else {
      try {
        const parsed = JSON.parse(jsonText || '{}');
        if (parsed && typeof parsed === 'object') setFormData(parsed);
      } catch {
        // Keep existing formData if JSON is invalid
      }
    }
    setMode(next);
  };

  return (
    <div className="space-y-3">
      {editableCols.length > 0 && (
        <div className="inline-flex rounded-lg border border-[#1f2b40] bg-[#0c121e] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => switchMode('form')}
            className={`rounded-md px-3 py-1 font-medium transition ${
              mode === 'form' ? 'bg-[#38bdf8]/15 text-[#38bdf8]' : 'text-[#8a9bb5]'
            }`}
          >
            Form Fields
          </button>
          <button
            type="button"
            onClick={() => switchMode('json')}
            className={`rounded-md px-3 py-1 font-medium transition ${
              mode === 'json' ? 'bg-[#38bdf8]/15 text-[#38bdf8]' : 'text-[#8a9bb5]'
            }`}
          >
            Raw JSON
          </button>
        </div>
      )}

      {mode === 'form' && editableCols.length > 0 ? (
        <div className="space-y-3">
          {editableCols.map(([col, rawType]) => {
            const typeStr = String(rawType).toLowerCase();
            const val = formData[col];
            const refTable = refTablesByCol[col];
            if (refTable) {
              const opts = optionsByTable[refTable] ?? [];
              const isLoading = loadingByTable[refTable];
              const strVal = val === null || val === undefined ? '' : String(val);
              const hasCurrent = strVal !== '' && opts.some((o) => o.id === strVal);
              return (
                <label key={col} className="grid gap-1.5 text-xs">
                  <div className="flex items-center justify-between text-[#8a9bb5]">
                    <span className="font-mono font-medium text-[#e6edf7]">{col}</span>
                    <span className="text-[11px]">→ {refTable}</span>
                  </div>
                  <select
                    className="select w-full"
                    value={strVal}
                    onChange={(e) => {
                      const next = e.target.value;
                      const parsed =
                        next === ''
                          ? ''
                          : typeStr.includes('number') || typeStr.includes('int')
                            ? Number(next)
                            : next;
                      setFormData({ ...formData, [col]: parsed });
                    }}
                  >
                    <option value="">
                      {isLoading && opts.length === 0
                        ? `Loading ${refTable}...`
                        : `-- Select ${refTable} --`}
                    </option>
                    {strVal !== '' && !hasCurrent && (
                      <option value={strVal}>{strVal}</option>
                    )}
                    {opts.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              );
            }
            if (typeStr.includes('boolean')) {
              return (
                <label
                  key={col}
                  className="flex cursor-pointer items-center justify-between rounded-xl border border-[#1f2b40] bg-[#0c121e]/70 px-3 py-2.5 text-xs"
                >
                  <span className="font-mono font-medium text-[#e6edf7]">{col}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(val)}
                    onChange={(e) =>
                      setFormData({ ...formData, [col]: e.target.checked })
                    }
                  />
                </label>
              );
            }
            return (
              <label key={col} className="grid gap-1.5 text-xs">
                <div className="flex items-center justify-between text-[#8a9bb5]">
                  <span className="font-mono font-medium text-[#e6edf7]">{col}</span>
                  <span className="text-[11px]">{typeStr}</span>
                </div>
                <input
                  className="input"
                  type={typeStr.includes('number') || typeStr.includes('int') ? 'number' : 'text'}
                  value={val ?? ''}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const parsed =
                      typeStr.includes('number') || typeStr.includes('int')
                        ? raw === ''
                          ? null
                          : Number(raw)
                        : raw;
                    setFormData({ ...formData, [col]: parsed });
                  }}
                />
              </label>
            );
          })}
        </div>
      ) : (
        <textarea
          className="textarea"
          rows={14}
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
        />
      )}
    </div>
  );
}

export function DataBrowser({
  stats,
  token,
  onError,
  initialTable,
  includeDeleted = false,
  config = dashboardConfig,
}: {
  stats: StatsPayload;
  token: string;
  onError: (msg: string) => void;
  initialTable?: string;
  includeDeleted?: boolean;
  config?: DashboardConfig;
}) {
  const allTables = useMemo(() => stats.tables.map((t) => t.name), [stats.tables]);
  const tables = useMemo(() => filterDataBrowserTables(allTables, config), [allTables, config]);
  const [table, setTable] = useState(
    initialTable && tables.includes(initialTable) ? initialTable : tables[0] || '',
  );
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(config.defaultDataBrowserPageSize);

  const [showInsert, setShowInsert] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<'form' | 'json'>('form');
  const [formData, setFormData] = useState<Record<string, any>>({});
  const [jsonText, setJsonText] = useState('{}');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (initialTable && tables.includes(initialTable)) {
      setTable(initialTable);
      setPage(0);
    } else if ((!table || !tables.includes(table)) && tables.length > 0) {
      setTable(tables[0]);
      setPage(0);
    }
  }, [initialTable, table, tables]);

  const [{ tables: schemaMap }] = useDashboardData<{
    tables: Record<string, Record<string, string>>;
  }>('/api/schema', token, { tables: {} }, 'Failed to load schema', onError);

  const [{ rows, total }, loadRows] = useDashboardData<{
    rows: Array<Record<string, any>>;
    total: number;
  }>(
    table
      ? `/api/rows?table=${encodeURIComponent(table)}&limit=${pageSize}&offset=${page * pageSize}&includeDeleted=${includeDeleted ? '1' : '0'}&q=${encodeURIComponent(search)}`
      : null,
    token,
    { rows: [], total: 0 },
    'Failed to load rows',
    onError,
  );

  const tableFields = schemaMap[table] ?? {};
  const { refTablesByCol, optionsByTable, loadingByTable } = useForeignKeyOptions(
    tableFields,
    allTables,
    token,
    showInsert || editingId !== null,
    config,
  );

  const openInsert = () => {
    const template: Record<string, any> = {};
    for (const [col, t] of Object.entries(tableFields)) {
      if (col === 'id' || col === 'updated_at' || col === 'deleted') continue;
      template[col] = String(t).includes('number')
        ? 0
        : String(t).includes('boolean')
          ? false
          : '';
    }
    setFormData(template);
    setJsonText(JSON.stringify(template, null, 2));
    setEditorMode(Object.keys(template).length > 0 ? 'form' : 'json');
    setShowInsert(true);
  };

  const openEdit = (row: Record<string, any>) => {
    const { id: _id, updated_at: _u, deleted: _d, ...rest } = row;
    setEditingId(String(row.id));
    setFormData(rest);
    setJsonText(JSON.stringify(rest, null, 2));
    setEditorMode(Object.keys(tableFields).length > 0 ? 'form' : 'json');
  };

  const resolvePayload = () =>
    editorMode === 'form' && Object.keys(tableFields).length > 0
      ? formData
      : JSON.parse(jsonText);

  const insertRow = async () => {
    try {
      const data = resolvePayload();
      await apiFetch('/api/rows', token, {
        method: 'POST',
        body: JSON.stringify({ action: 'insert', table, data }),
      });
      setShowInsert(false);
      onError('');
      await loadRows();
    } catch (e: any) {
      onError(e?.message || 'Insert failed');
    }
  };

  const saveEdit = async () => {
    if (!editingId) return;
    try {
      const data = resolvePayload();
      await apiFetch('/api/rows', token, {
        method: 'POST',
        body: JSON.stringify({ action: 'update', table, id: editingId, data }),
      });
      setEditingId(null);
      onError('');
      await loadRows();
    } catch (e: any) {
      onError(e?.message || 'Update failed');
    }
  };

  const removeRow = async (id: string) => {
    try {
      await apiFetch('/api/rows', token, {
        method: 'POST',
        body: JSON.stringify({ action: 'remove', table, id }),
      });
      setConfirmDeleteId(null);
      await loadRows();
    } catch (e: any) {
      onError(e?.message || 'Delete failed');
    }
  };

  const columns = useMemo<Column<Record<string, any>>[]>(() => {
    const idCol: Column<Record<string, any>> = {
      key: 'id',
      header: 'ID',
      render: (r) => (
        <div className="flex items-center gap-1.5 font-mono text-xs">
          <span className="max-w-[130px] truncate" title={String(r.id)}>
            {r.id}
          </span>
          <button
            type="button"
            onClick={() => void navigator.clipboard?.writeText(String(r.id))}
            title="Copy ID"
            className="text-[#8a9bb5] hover:text-[#38bdf8]"
          >
            <Copy size={12} />
          </button>
        </div>
      ),
    };

    const schemaCols = Object.entries(tableFields)
      .filter(
        ([col]) =>
          col !== 'id' &&
          col !== 'updated_at' &&
          col !== 'deleted' &&
          !isDataBrowserColumnExcluded(col, config),
      )
      .slice(0, 6);

    const middleCols: Column<Record<string, any>>[] =
      schemaCols.length > 0
        ? schemaCols.map(([col, type]) => ({
            key: `col_${col}`,
            header: col,
            render: (r) => formatCell(r[col], String(type)),
          }))
        : [
            {
              key: 'payload',
              header: 'Payload',
              render: (r) => (
                <pre className="code m-0 max-h-24 overflow-auto text-[11px]">
                  {JSON.stringify(r, null, 2)}
                </pre>
              ),
            },
          ];

    return [
      idCol,
      ...middleCols,
      {
        key: 'updated',
        header: 'Updated',
        render: (r) => (
          <span className="whitespace-nowrap font-mono text-xs text-[#8a9bb5]">
            {r.updated_at ? new Date(r.updated_at).toLocaleString() : '—'}
          </span>
        ),
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (r) => (
          <ActionMenu
            items={[
              { label: 'Edit', icon: <Pencil size={13} />, onClick: () => openEdit(r) },
              {
                label: 'Delete',
                icon: <Trash2 size={13} />,
                danger: true,
                onClick: () => setConfirmDeleteId(String(r.id)),
              },
            ]}
          />
        ),
      },
    ];
  }, [tableFields, config]);

  if (tables.length === 0) {
    return (
      <PageCard title="Data Browser" icon={<Database size={16} />}>
        <div className="py-6 text-center text-sm text-[#8a9bb5]">
          No schema tables defined.
        </div>
      </PageCard>
    );
  }

  return (
    <PageCard
      title={table ? `Data Browser — ${table}` : 'Data Browser'}
      subtitle={`${total.toLocaleString()} row(s)`}
      icon={<Database size={16} />}
      actions={
        <>
          <select
            className="select"
            value={table}
            onChange={(e) => {
              setTable(e.target.value);
              setPage(0);
              setEditingId(null);
            }}
          >
            {tables.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <div className="relative">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8a9bb5]"
            />
            <input
              className="input pl-8"
              style={{ width: 210 }}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search text or id..."
            />
          </div>
          {config.allowDataBrowserCreate && (
            <button className="btn btn-primary btn-sm" onClick={openInsert}>
              <Plus size={14} /> Insert Row
            </button>
          )}
        </>
      }
    >
      <DataTable
        rows={rows}
        rowKey={(r) => String(r.id)}
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setPageSize(next);
          setPage(0);
        }}
        emptyTitle={`No rows in ${table}`}
        emptyDescription="Insert a row or adjust your search filter."
        columns={columns}
      />

      <SlideOver
        open={showInsert || editingId !== null}
        title={showInsert ? `Insert Row into ${table}` : `Edit Row in ${table}`}
        subtitle={showInsert ? 'Fill in typed fields or edit raw JSON' : (editingId ?? undefined)}
        onClose={() => (showInsert ? setShowInsert(false) : setEditingId(null))}
        footer={
          <>
            <button className="btn" onClick={() => (showInsert ? setShowInsert(false) : setEditingId(null))}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={showInsert ? insertRow : saveEdit}>
              {showInsert ? 'Save Row' : 'Save Changes'}
            </button>
          </>
        }
      >
        <RowEditor
          fields={tableFields}
          mode={editorMode}
          setMode={setEditorMode}
          formData={formData}
          setFormData={setFormData}
          jsonText={jsonText}
          setJsonText={setJsonText}
          refTablesByCol={refTablesByCol}
          optionsByTable={optionsByTable}
          loadingByTable={loadingByTable}
        />
      </SlideOver>

      <ConfirmDialog
        open={confirmDeleteId !== null}
        title="Delete Row"
        description={`Soft-delete row "${confirmDeleteId}" from "${table}"? Sync clients will receive the tombstone on next pull.`}
        onCancel={() => setConfirmDeleteId(null)}
        onConfirm={() => (confirmDeleteId ? removeRow(confirmDeleteId) : undefined)}
      />
    </PageCard>
  );
}
