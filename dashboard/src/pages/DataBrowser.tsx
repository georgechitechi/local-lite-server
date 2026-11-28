import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns,
  Database,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { apiFetch, useDashboardData, type StatsPayload } from '../api';
import { PageCard } from '../components/PageCard';
import { SlideOver } from '../components/SlideOver';

const PAGE_SIZE = 25;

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
      ? `/api/rows?table=${encodeURIComponent(table)}&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}&includeDeleted=${includeDeleted ? '1' : '0'}&q=${encodeURIComponent(search)}`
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
        <div className="kpi-sub">No schema tables defined.</div>
      </PageCard>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <PageCard
      title={table ? `Data Browser — ${table}` : 'Data Browser'}
      subtitle={`${total} row(s)`}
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
          <label className="kpi-sub" style={{ margin: 0, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(e) => {
                setIncludeDeleted(e.target.checked);
                setPage(0);
              }}
            />{' '}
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
              setShowInsert((v) => !v);
            }}
          >
            <Plus size={14} /> Insert Row
          </button>
        </>
      }
    >

      {showSchema && (
        <div style={{ margin: '12px 0', padding: 12, background: 'rgba(255,255,255,0.03)', borderRadius: 8 }}>
          <div className="card-title">Schema Columns — {table}</div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {Object.entries(tableFields).map(([col, type]) => (
              <span key={col} className="pill pill-muted">
                <strong>{col}</strong>: {String(type)}
              </span>
            ))}
          </div>
        </div>
      )}

      <table className="table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Payload</th>
            <th>Updated</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={4} className="kpi-sub">
                No rows found.
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.id}>
                <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{r.id}</td>
                <td>
                  <pre className="code" style={{ margin: 0, maxHeight: 120 }}>
                    {JSON.stringify(r, null, 2)}
                  </pre>
                </td>
                <td className="mono">{r.updated_at ? new Date(r.updated_at).toLocaleString() : '—'}</td>
                <td>
                  <div className="row" style={{ gap: 6 }}>
                    <button className="btn btn-sm" onClick={() => startEdit(r)}>
                      <Pencil size={12} /> Edit
                    </button>
                    <button className="btn btn-danger btn-sm" onClick={() => removeRow(r.id)}>
                      <Trash2 size={12} /> Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      <div className="row" style={{ justifyContent: 'space-between', marginTop: 12 }}>
        <span className="kpi-sub">
          Showing {rows.length} of {total} rows (page {page + 1} / {totalPages})
        </span>
        <div className="row" style={{ gap: 6 }}>
          <button
            className="btn btn-sm"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >
            <ChevronLeft size={14} /> Prev
          </button>
          <button
            className="btn btn-sm"
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      </div>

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
