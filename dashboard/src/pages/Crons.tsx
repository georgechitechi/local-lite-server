import { Clock, Play } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';

interface CronRow {
  name: string;
  schedule: string;
  enabled: boolean;
  nextRunAt: number;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastError: string | null;
}

export function Crons({
  token,
  onError,
}: {
  token: string;
  onError: (msg: string) => void;
}) {
  const [{ rows }, load] = useDashboardData<{ rows: CronRow[] }>(
    '/api/crons',
    token,
    { rows: [] },
    'Failed to load scheduled jobs',
    onError,
  );

  const runNow = async (name: string) => {
    try {
      await apiFetch('/api/crons/run', token, {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      onError('');
      await load();
    } catch (e: any) {
      onError(e?.message || 'Failed to run job');
    }
  };

  return (
    <PageCard
      title={`Scheduled Jobs (${rows.length})`}
      subtitle="Define jobs in src/crons.ts"
      icon={<Clock size={16} />}
    >
      <DataTable
        rows={rows}
        rowKey={(r) => r.name}
        defaultPageSize={10}
        emptyTitle="No scheduled jobs registered"
        emptyDescription="Export cron handlers in src/crons.ts to schedule recurring jobs."
        columns={[
          {
            key: 'name',
            header: 'Name',
            render: (r) => <span className="font-mono text-xs">{r.name}</span>,
          },
          {
            key: 'schedule',
            header: 'Schedule',
            render: (r) => <span className="font-mono text-xs text-[#8a9bb5]">{r.schedule}</span>,
          },
          {
            key: 'status',
            header: 'Status',
            render: (r) => {
              const cls =
                r.lastStatus === 'error'
                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                  : r.enabled
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : 'border-[#1f2b40] bg-[#0c121e] text-[#8a9bb5]';
              return (
                <div>
                  <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${cls}`}>
                    {r.lastStatus ?? (r.enabled ? 'scheduled' : 'disabled')}
                  </span>
                  {r.lastError && (
                    <div className="mt-1 text-xs text-rose-400">{r.lastError}</div>
                  )}
                </div>
              );
            },
          },
          {
            key: 'lastRun',
            header: 'Last Run',
            render: (r) => (
              <span className="font-mono text-xs text-[#8a9bb5]">
                {r.lastRunAt ? new Date(r.lastRunAt).toLocaleString() : 'Never'}
              </span>
            ),
          },
          {
            key: 'nextRun',
            header: 'Next Run',
            render: (r) => (
              <span className="font-mono text-xs text-[#8a9bb5]">
                {r.nextRunAt ? new Date(r.nextRunAt).toLocaleString() : '—'}
              </span>
            ),
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <button className="btn btn-sm" onClick={() => void runNow(r.name)}>
                <Play size={12} /> Run now
              </button>
            ),
          },
        ]}
      />
    </PageCard>
  );
}
