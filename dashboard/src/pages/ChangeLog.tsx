import { useMemo, useState } from 'react';
import { History, Minimize2, Search } from 'lucide-react';
import { apiFetch, useDashboardData, type StatsPayload } from '../api';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';
import { SlideOver } from '../components/SlideOver';

export function ChangeLog({
  stats,
  token,
  onError,
  onRefreshStats,
}: {
  stats: StatsPayload;
  token: string;
  onError: (msg: string) => void;
  onRefreshStats: () => Promise<void>;
}) {
  const [days, setDays] = useState('30');
  const [compactOpen, setCompactOpen] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState('');

  const [{ rows }, load] = useDashboardData<{ rows: Array<Record<string, any>> }>(
    '/api/changes?limit=200',
    token,
    { rows: [] },
    'Failed to load change log',
    onError,
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        String(r.table_name ?? '').toLowerCase().includes(q) ||
        String(r.row_id ?? '').toLowerCase().includes(q) ||
        String(r.operation ?? '').toLowerCase().includes(q) ||
        String(r.id ?? '').includes(q),
    );
  }, [rows, search]);

  const compact = async () => {
    setCompacting(true);
    try {
      const out = await apiFetch<{ deleted: number; compactedFloor: number }>(
        '/api/changes/compact',
        token,
        {
          method: 'POST',
          body: JSON.stringify({ retentionDays: Number(days || 30) }),
        },
      );
      setMsg(`Pruned ${out.deleted} row(s). New compacted floor: ${out.compactedFloor}`);
      setCompactOpen(false);
      await Promise.all([load(), onRefreshStats()]);
    } catch (e: any) {
      onError(e?.message || 'Compaction failed');
    } finally {
      setCompacting(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageCard
        title="Change Log"
        subtitle={`Checkpoint: ${stats.sync.checkpoint} · Compacted floor: ${stats.sync.compactedFloor}`}
        icon={<History size={16} />}
        actions={
          <>
            <div className="relative">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8a9bb5]"
              />
              <input
                className="input pl-8"
                style={{ width: 210 }}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter table or row id..."
              />
            </div>
            <button className="btn btn-primary btn-sm" onClick={() => setCompactOpen(true)}>
              <Minimize2 size={14} /> Compact Log
            </button>
          </>
        }
      >
        {msg && (
          <div className="mb-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
            {msg}
          </div>
        )}
        <DataTable
          rows={filtered}
          rowKey={(r) => String(r.id)}
          defaultPageSize={10}
          emptyTitle="No changes logged"
          emptyDescription="Mutations synced through the engine will appear here."
          columns={[
            {
              key: 'id',
              header: 'Seq',
              render: (r) => <span className="font-mono text-xs text-[#38bdf8]">{r.id}</span>,
            },
            {
              key: 'table_name',
              header: 'Table',
              render: (r) => (
                <span className="inline-flex rounded-full border border-[#1f2b40] bg-[#0c121e] px-2.5 py-0.5 font-mono text-[11px]">
                  {r.table_name}
                </span>
              ),
            },
            {
              key: 'operation',
              header: 'Operation',
              render: (r) => {
                const op = String(r.operation || '').toLowerCase();
                if (!op) return <span className="text-xs text-[#8a9bb5]">—</span>;
                const cls =
                  op === 'remove' || op === 'delete'
                    ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                    : op === 'insert'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                      : 'border-sky-500/35 bg-sky-500/10 text-sky-300';
                return (
                  <span className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${cls}`}>
                    {op}
                  </span>
                );
              },
            },
            {
              key: 'row_id',
              header: 'Row ID',
              render: (r) => <span className="font-mono text-xs text-[#8a9bb5]">{r.row_id}</span>,
            },
            {
              key: 'ts',
              header: 'Timestamp',
              align: 'right',
              render: (r) => (
                <span className="font-mono text-xs text-[#8a9bb5]">
                  {r.ts ? new Date(Number(r.ts)).toLocaleString() : '—'}
                </span>
              ),
            },
          ]}
        />
      </PageCard>

      <SlideOver
        open={compactOpen}
        title="Compact Change Log"
        subtitle="Prune old change records and advance compacted floor"
        onClose={() => setCompactOpen(false)}
        footer={
          <>
            <button className="btn" onClick={() => setCompactOpen(false)}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={compacting} onClick={compact}>
              <Minimize2 size={14} /> {compacting ? 'Compacting...' : 'Run Compaction'}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-[#1f2b40] bg-[#0c121e]/70 p-3 text-[#8a9bb5]">
            Deletes change log entries older than the retention window. Clients synced before the
            new compacted floor will automatically fall back to a snapshot pull.
          </div>
          <label className="grid gap-1.5">
            <span className="text-[#8a9bb5]">Retention Window (days)</span>
            <input
              className="input"
              type="number"
              min={1}
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </label>
        </div>
      </SlideOver>
    </div>
  );
}
