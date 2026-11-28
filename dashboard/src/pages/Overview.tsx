import { useEffect, useState } from 'react';
import { Activity, ArrowRight, Copy, Cpu, Database, Globe, History, Layers, MailCheck, Radio, ShieldCheck } from 'lucide-react';
import { useDashboardData, type StatsPayload } from '../api';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';

function Sparkline({ values, color }: { values: number[]; color: string }) {
  const pts = values.length >= 2 ? values : [values[0] ?? 0, values[0] ?? 0];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * 100;
    const y = 24 - ((v - min) / span) * 18 - 3;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = coords.join(' ');
  const area = `0,26 ${line} 100,26`;

  return (
    <svg
      viewBox="0 0 100 26"
      preserveAspectRatio="none"
      className="mt-2.5 h-6 w-full overflow-visible"
      aria-hidden="true"
    >
      <polygon points={area} fill={color} fillOpacity={0.14} />
      <polyline
        fill="none"
        stroke={color}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={line}
      />
    </svg>
  );
}

function fmtUptime(ms: number) {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  return `${(ms / 3_600_000).toFixed(1)}h`;
}

export function Overview({
  stats,
  token,
  onOpenTable,
  onToast,
}: {
  stats: StatsPayload;
  token: string;
  onOpenTable?: (table: string) => void;
  onToast?: (msg: string) => void;
}) {
  const [{ endpoints }] = useDashboardData<{
    endpoints: Array<{ method: string; path: string; group: string }>;
  }>('/api/endpoints', token, { endpoints: [] }, 'Failed to load endpoints', () => {});

  const [history, setHistory] = useState<{
    checkpoint: number[];
    changes: number[];
    ws: number[];
    outbox: number[];
    memory: number[];
  }>({
    checkpoint: [],
    changes: [],
    ws: [],
    outbox: [],
    memory: [],
  });

  useEffect(() => {
    setHistory((prev) => ({
      checkpoint: [...prev.checkpoint, stats.sync.checkpoint].slice(-20),
      changes: [...prev.changes, stats.sync.changeLogCount].slice(-20),
      ws: [...prev.ws, stats.ws.connectedClients].slice(-20),
      outbox: [...prev.outbox, stats.outbox.pending].slice(-20),
      memory: [...prev.memory, stats.server.memoryMb].slice(-20),
    }));
  }, [stats]);

  const copyBaseUrl = () => {
    void navigator.clipboard?.writeText(window.location.origin);
    onToast?.(`Copied ${window.location.origin}`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-[#1f2b40] bg-[#111927]/80 px-4 py-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center justify-between gap-2 md:justify-start md:gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
            <ShieldCheck size={15} /> Engine Healthy
          </span>
          <button className="btn btn-sm md:hidden" onClick={copyBaseUrl}>
            <Copy size={13} /> Copy Base URL
          </button>
          <div className="flex w-full flex-wrap items-center gap-1.5 text-xs text-[#8a9bb5] md:w-auto">
            <span className="rounded-lg border border-[#1f2b40] bg-[#0c121e] px-2.5 py-1">
              Dialect: <strong className="text-[#e6edf7]">{stats.server.dialect}</strong>
            </span>
            <span className="rounded-lg border border-[#1f2b40] bg-[#0c121e] px-2.5 py-1">
              Mode:{' '}
              <strong className="text-[#e6edf7]">
                {stats.server.multiInstance ? 'multi-instance' : 'single-node'}
              </strong>
            </span>
            <span className="rounded-lg border border-[#1f2b40] bg-[#0c121e] px-2.5 py-1">
              RAM: <strong className="text-[#e6edf7]">{stats.server.memoryMb} MB</strong>
            </span>
          </div>
        </div>
        <button className="btn btn-sm hidden shrink-0 md:inline-flex" onClick={copyBaseUrl}>
          <Copy size={13} /> Copy Base URL
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-[#1f2b40] bg-[#111927] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#8a9bb5]">
            <span>Sync Clock</span>
            <Activity size={14} className="text-[#38bdf8]" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-[#e6edf7]">
            {stats.sync.checkpoint}
          </div>
          <div className="mt-1 text-xs text-[#8a9bb5]">
            Compacted floor: {stats.sync.compactedFloor}
          </div>
          <Sparkline values={history.checkpoint} color="#38bdf8" />
        </div>

        <div className="rounded-2xl border border-[#1f2b40] bg-[#111927] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#8a9bb5]">
            <span>Change Log</span>
            <History size={14} className="text-[#38bdf8]" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-[#e6edf7]">
            {stats.sync.changeLogCount}
          </div>
          <div className="mt-1 text-xs text-[#8a9bb5]">Synced change records</div>
          <Sparkline values={history.changes} color="#38bdf8" />
        </div>

        <div className="rounded-2xl border border-[#1f2b40] bg-[#111927] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#8a9bb5]">
            <span>WebSocket &amp; Presence</span>
            <Radio size={14} className="text-[#34d399]" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-[#e6edf7]">
            {stats.ws.connectedClients}{' '}
            <span className="text-sm font-normal text-[#8a9bb5]">clients</span>
          </div>
          <div className="mt-1 text-xs text-[#8a9bb5]">
            {stats.ws.activeLensSubs} lens subs · {stats.ws.presenceRooms} rooms
          </div>
          <Sparkline values={history.ws} color="#34d399" />
        </div>

        <div className="rounded-2xl border border-[#1f2b40] bg-[#111927] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#8a9bb5]">
            <span>Outbox Queue</span>
            <MailCheck size={14} className="text-[#fbbf24]" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-[#e6edf7]">
            {stats.outbox.pending}{' '}
            <span className="text-sm font-normal text-[#8a9bb5]">pending</span>
          </div>
          <div className="mt-1 text-xs text-[#8a9bb5]">
            {stats.outbox.delivered} delivered · {stats.outbox.deadLetter} dead
          </div>
          <Sparkline values={history.outbox} color="#fbbf24" />
        </div>

        <div className="rounded-2xl border border-[#1f2b40] bg-[#111927] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#8a9bb5]">
            <span>Runtime</span>
            <Cpu size={14} className="text-[#a78bfa]" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-[#e6edf7]">
            {fmtUptime(stats.server.uptimeMs)}
          </div>
          <div className="mt-1 text-xs text-[#8a9bb5]">
            {stats.server.dialect} · {stats.server.memoryMb} MB · {stats.server.nodeVersion}
          </div>
          <Sparkline values={history.memory} color="#a78bfa" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PageCard
          title="Schema Tables"
          subtitle={`${stats.tables.length} table(s)`}
          icon={<Database size={16} />}
        >
          <DataTable
            rows={stats.tables}
            rowKey={(t) => t.name}
            defaultPageSize={10}
            emptyTitle="No schema tables defined"
            emptyDescription="Define tables in src/schema.ts to start syncing."
            columns={[
              {
                key: 'name',
                header: 'Table',
                render: (t) =>
                  onOpenTable ? (
                    <button
                      type="button"
                      onClick={() => onOpenTable(t.name)}
                      className="inline-flex items-center gap-1.5 font-mono text-xs text-[#38bdf8] hover:underline"
                    >
                      {t.name} <ArrowRight size={11} />
                    </button>
                  ) : (
                    <span className="font-mono text-xs">{t.name}</span>
                  ),
              },
              {
                key: 'count',
                header: 'Active Rows',
                align: 'right',
                render: (t) => (
                  <span className="font-mono text-xs tabular-nums text-[#8a9bb5]">
                    {t.count.toLocaleString()}
                  </span>
                ),
              },
            ]}
          />
        </PageCard>

        <PageCard
          title="Registered Engine Surface"
          subtitle="Commands, Sync Lenses, and Projections"
          icon={<Layers size={16} />}
        >
          <div className="space-y-4">
            <div>
              <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-[#8a9bb5]">
                Commands ({stats.commands.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {stats.commands.length ? (
                  stats.commands.map((c) => (
                    <span
                      key={c.name}
                      className="inline-flex items-center rounded-full border border-[#38bdf8]/30 bg-[#38bdf8]/10 px-2.5 py-0.5 font-mono text-xs text-[#38bdf8]"
                    >
                      {c.name}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-[#8a9bb5]">None registered</span>
                )}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-[#8a9bb5]">
                Sync Lenses ({stats.lenses.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {stats.lenses.length ? (
                  stats.lenses.map((l) => (
                    <span
                      key={l}
                      className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs text-emerald-300"
                    >
                      {l}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-[#8a9bb5]">None registered</span>
                )}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-[#8a9bb5]">
                Projections ({stats.projections.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {stats.projections.length ? (
                  stats.projections.map((p) => (
                    <span
                      key={p}
                      className="inline-flex items-center rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 font-mono text-xs text-violet-300"
                    >
                      {p}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-[#8a9bb5]">None registered</span>
                )}
              </div>
            </div>
          </div>
        </PageCard>
      </div>

      <PageCard
        title={`Active Endpoints (${endpoints.length})`}
        subtitle="Mounted HTTP and WebSocket surface"
        icon={<Globe size={16} />}
      >
        <DataTable
          rows={endpoints}
          rowKey={(ep) => `${ep.method}:${ep.path}`}
          defaultPageSize={10}
          emptyTitle="No endpoints discovered"
          columns={[
            {
              key: 'method',
              header: 'Method',
              render: (ep) => (
                <span className="inline-flex rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                  {ep.method}
                </span>
              ),
            },
            {
              key: 'path',
              header: 'Path',
              render: (ep) => <span className="font-mono text-xs">{ep.path}</span>,
            },
            {
              key: 'group',
              header: 'Group',
              align: 'right',
              render: (ep) => (
                <span className="inline-flex rounded-full border border-[#1f2b40] bg-[#0c121e] px-2.5 py-0.5 text-[11px] text-[#8a9bb5]">
                  {ep.group}
                </span>
              ),
            },
          ]}
        />
      </PageCard>
    </div>
  );
}
