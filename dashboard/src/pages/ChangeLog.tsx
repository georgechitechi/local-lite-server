import { useState } from 'react';
import { History, Minimize2 } from 'lucide-react';
import { apiFetch, useDashboardData, type StatsPayload } from '../api';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';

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
  const [msg, setMsg] = useState('');
  const [{ rows }, load] = useDashboardData<{ rows: Array<Record<string, any>> }>(
    '/api/changes?limit=200',
    token,
    { rows: [] },
    'Failed to load change log',
    onError,
  );

  const compact = async () => {
    try {
      const out = await apiFetch<{ deleted: number; compactedFloor: number }>(
        '/api/changes/compact',
        token,
        {
          method: 'POST',
          body: JSON.stringify({ retentionDays: Number(days || 30) }),
        },
      );
      setMsg(
        `Pruned ${out.deleted} row(s). New compacted floor: ${out.compactedFloor}`,
      );
      await Promise.all([load(), onRefreshStats()]);
    } catch (e: any) {
      onError(e?.message || 'Compaction failed');
    }
  };

  return (
    <PageCard
      title="Change Log"
      subtitle={`Checkpoint: ${stats.sync.checkpoint} · Compacted floor: ${stats.sync.compactedFloor}`}
      icon={<History size={16} />}
      actions={
        <>
          <input
            className="input"
            type="number"
            style={{ width: 90 }}
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
          <button className="btn btn-primary btn-sm" onClick={compact}>
            <Minimize2 size={14} /> Compact Older Than Days
          </button>
        </>
      }
    >
      {msg && (
        <div className="mb-3 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {msg}
        </div>
      )}
      <DataTable
        rows={rows}
        rowKey={(r) => String(r.id)}
        defaultPageSize={10}
        emptyTitle="No changes logged"
        emptyDescription="Mutations synced through the engine will appear here."
        columns={[
          {
            key: 'id',
            header: 'Seq',
            render: (r) => <span className="font-mono text-xs">{r.id}</span>,
          },
          {
            key: 'table_name',
            header: 'Table',
            render: (r) => <span className="font-mono text-xs">{r.table_name}</span>,
          },
          {
            key: 'row_id',
            header: 'Row ID',
            render: (r) => <span className="font-mono text-xs">{r.row_id}</span>,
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
  );
}
