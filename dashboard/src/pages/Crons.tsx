import { useMemo, useState } from 'react';
import { Clock, Eye, Play, Search } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { ActionMenu } from '../components/ActionMenu';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';
import { SlideOver } from '../components/SlideOver';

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
  const [inspectJob, setInspectJob] = useState<CronRow | null>(null);
  const [search, setSearch] = useState('');
  const [{ rows }, load] = useDashboardData<{ rows: CronRow[] }>(
    '/api/crons',
    token,
    { rows: [] },
    'Failed to load scheduled jobs',
    onError,
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) => r.name.toLowerCase().includes(q) || r.schedule.toLowerCase().includes(q),
    );
  }, [rows, search]);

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
      title={`Scheduled Jobs (${filtered.length})`}
        subtitle="Multi-instance locked cron scheduler"
        icon={<Clock size={16} />}
        actions={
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
              placeholder="Filter jobs..."
            />
          </div>
        }
      >
        <DataTable
          rows={filtered}
          rowKey={(r) => r.name}
          defaultPageSize={10}
          emptyTitle="No scheduled jobs registered"
          emptyDescription="Export cron handlers in src/crons.ts to schedule recurring jobs."
          columns={[
            {
              key: 'name',
              header: 'Name',
              render: (r) => <span className="font-mono text-xs text-[#e6edf7]">{r.name}</span>,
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
                  <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${cls}`}>
                    {r.lastStatus ?? (r.enabled ? 'scheduled' : 'disabled')}
                  </span>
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
              header: '',
              align: 'right',
              render: (r) => (
                <ActionMenu
                  items={[
                    {
                      label: 'Details',
                      icon: <Eye size={13} />,
                      onClick: () => setInspectJob(r),
                    },
                    {
                      label: 'Run now',
                      icon: <Play size={13} />,
                      onClick: () => void runNow(r.name),
                    },
                  ]}
                />
              ),
            },
          ]}
        />

        <SlideOver
          open={inspectJob !== null}
          title={inspectJob ? `Cron: ${inspectJob.name}` : 'Cron Details'}
          subtitle={inspectJob ? `Schedule: ${inspectJob.schedule}` : undefined}
          onClose={() => setInspectJob(null)}
          footer={
            <>
              <button className="btn" onClick={() => setInspectJob(null)}>
                Close
              </button>
              {inspectJob && (
                <button
                  className="btn btn-primary"
                  onClick={async () => {
                    await runNow(inspectJob.name);
                    setInspectJob(null);
                  }}
                >
                  <Play size={14} /> Run Now
                </button>
              )}
            </>
          }
        >
          {inspectJob && (
            <div className="space-y-3 text-xs">
              <div className="space-y-1.5 rounded-xl border border-[#1f2b40] bg-[#0c121e]/70 p-3">
                <div><span className="text-[#8a9bb5]">Enabled:</span> {inspectJob.enabled ? 'Yes' : 'No'}</div>
                <div><span className="text-[#8a9bb5]">Last Status:</span> {inspectJob.lastStatus ?? '—'}</div>
                <div><span className="text-[#8a9bb5]">Last Run:</span> {inspectJob.lastRunAt ? new Date(inspectJob.lastRunAt).toLocaleString() : 'Never'}</div>
                <div><span className="text-[#8a9bb5]">Next Run:</span> {inspectJob.nextRunAt ? new Date(inspectJob.nextRunAt).toLocaleString() : '—'}</div>
              </div>
              {inspectJob.lastError && (
                <div>
                  <div className="mb-1 text-xs font-semibold text-rose-300">Last Error</div>
                  <pre className="code border-rose-500/35 text-rose-300">{inspectJob.lastError}</pre>
                </div>
              )}
            </div>
          )}
        </SlideOver>
    </PageCard>
  );
}
