import { useEffect, useState } from 'react';
import {
  Columns,
  Copy,
  Database,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { apiFetch, useDashboardData, type StatsPayload } from '../api';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';
import { SlideOver } from '../components/SlideOver';

export function DataBrowser({
  stats,
  token,
  onError,
}: {
  stats: StatsPayload;
  token: string;
  onError: (msg: string) => void;
}) {
  const tables = stats.tables.map((t) => t.name);
  const [table, setTable] = useState(tables[0] ?? '');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [showInsert, setShowInsert] = useState(false);
  const [showSchema, setShowSchema] = useState(false);
  const [draftJson, setDraftJson] = useState('{\n  "title": "New item"\n}');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editJson, setEditJson] = useState('');

  useEffect(() => {
    if (!table && tables.length > 0) setTable(tables[0]);
  }, [table, tables]);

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

  const insertRow = async () => {
    try {
      const data = JSON.parse(draftJson);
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

  const startEdit = (row: Record<string, any>) => {
    const { id: _id, updated_at: _u, deleted: _d, ...rest } = row;
    setEditingId(row.id);
    setEditJson(JSON.stringify(rest, null, 2));
  };

  const saveEdit = async () => {
    if (!editingId) return;
    try {
      const data = JSON.parse(editJson);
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
      await loadRows();
    } catch (e: any) {
      onError(e?.message || 'Delete failed');
    }
  };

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
          <div className="row" style={{ gap: 6 }}>
            <Search size={14} />
            <input
              className="input"
              style={{ width: 170 }}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search text or id..."
            />
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[#8a9bb5]">
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(e) => {
                setIncludeDeleted(e.target.checked);
                setPage(0);
              }}
            />
            Include deleted
          </label>
          <button className="btn btn-sm" onClick={() => setShowSchema((v) => !v)}>
            <Columns size={14} /> Schema ({Object.keys(tableFields).length})
          </button>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              const template: Record<string, any> = {};
              for (const [col, t] of Object.entries(tableFields)) {
                if (col === 'id' || col === 'updated_at' || col === 'deleted') continue;
                template[col] = t.includes('number') ? 0 : t.includes('boolean') ? false : '';
              }
              if (Object.keys(template).length) setDraftJson(JSON.stringify(template, null, 2));
              setShowInsert(true);
            }}
          >
            <Plus size={14} /> Insert Row
          </button>
        </>
      }
    >
      {showSchema && (
        <div className="mb-4 rounded-xl border border-[#1f2b40] bg-[#0c121e]/70 p-3.5">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#8a9bb5]">
            Schema: {table}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(tableFields).map(([col, type]) => (
              <span
                key={col}
                className="inline-flex items-center gap-1 rounded-full border border-[#1f2b40] bg-[#111927] px-2.5 py-0.5 text-xs"
              >
                <strong className="text-[#e6edf7]">{col}</strong>
                <span className="text-[#8a9bb5]">: {String(type)}</span>
              </span>
            ))}
          </div>
        </div>
      )}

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
        columns={[
          {
            key: 'id',
            header: 'ID',
            render: (r) => (
              <div className="flex items-center gap-1.5 font-mono text-xs">
                <span className="max-w-[140px] truncate" title={String(r.id)}>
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
          },
          {
            key: 'payload',
            header: 'Payload',
            render: (r) => (
              <pre className="code m-0 max-h-28 overflow-auto text-[11px]">
                {JSON.stringify(r, null, 2)}
              </pre>
            ),
          },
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
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="inline-flex items-center gap-1.5">
                <button className="btn btn-sm" onClick={() => startEdit(r)}>
                  <Pencil size={12} /> Edit
                </button>
                <button className="btn btn-danger btn-sm" onClick={() => void removeRow(r.id)}>
                  <Trash2 size={12} /> Delete
                </button>
              </div>
            ),
          },
        ]}
      />

      <SlideOver
        open={showInsert}
        title={`Insert Row into ${table}`}
        subtitle="Provide JSON fields for the new record"
        onClose={() => setShowInsert(false)}
        footer={
          <>
            <button className="btn" onClick={() => setShowInsert(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={insertRow}>
              Save Row
            </button>
          </>
        }
      >
        <textarea
          className="textarea"
          rows={14}
          value={draftJson}
          onChange={(e) => setDraftJson(e.target.value)}
          style={{ fontFamily: 'monospace', fontSize: 13 }}
        />
      </SlideOver>

      <SlideOver
        open={editingId !== null}
        title={`Edit Row in ${table}`}
        subtitle={editingId ?? undefined}
        onClose={() => setEditingId(null)}
        footer={
          <>
            <button className="btn" onClick={() => setEditingId(null)}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={saveEdit}>
              Save Changes
            </button>
          </>
        }
      >
        <textarea
          className="textarea"
          rows={14}
          value={editJson}
          onChange={(e) => setEditJson(e.target.value)}
          style={{ fontFamily: 'monospace', fontSize: 13 }}
        />
      </SlideOver>
    </PageCard>
  );
}
