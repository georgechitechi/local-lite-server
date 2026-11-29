import { useState } from 'react';
import { Eye, MailCheck, RotateCcw, Trash2 } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { ActionMenu } from '../components/ActionMenu';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';
import { SlideOver } from '../components/SlideOver';

export function Outbox({
  token,
  onError,
}: {
  token: string;
  onError: (msg: string) => void;
}) {
  const [status, setStatus] = useState('all');
  const [inspectRow, setInspectRow] = useState<Record<string, any> | null>(null);

  const [{ rows }, load] = useDashboardData<{ rows: Array<Record<string, any>> }>(
    `/api/outbox?status=${encodeURIComponent(status)}`,
    token,
    { rows: [] },
    'Failed to load outbox',
    onError,
  );

  const retry = async (id: string) => {
    await apiFetch('/api/outbox/retry', token, {
      method: 'POST',
      body: JSON.stringify({ id }),
    });
    await load();
  };

  const purgeDelivered = async () => {
    await apiFetch('/api/outbox/purge', token, { method: 'POST' });
    await load();
  };

  const formatJson = (raw: unknown) => {
    if (typeof raw !== 'string') return JSON.stringify(raw, null, 2);
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  };

  return (
    <PageCard
      title={`Outbox Queue (${rows.length})`}
        subtitle="Queued webhook and side-effect events"
        icon={<MailCheck size={16} />}
        actions={
          <>
            <select
              className="select"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="delivered">Delivered</option>
              <option value="dead_letter">Dead Letter</option>
            </select>
            <button className="btn btn-sm" onClick={purgeDelivered}>
              <Trash2 size={14} /> Purge Delivered
            </button>
          </>
        }
      >
        <DataTable
          rows={rows}
          rowKey={(r) => String(r.id)}
          defaultPageSize={10}
          emptyTitle="Outbox is empty"
          emptyDescription="Queued webhook and side-effect events appear here."
          columns={[
            {
              key: 'topic',
              header: 'Topic',
              render: (r) => <span className="font-mono text-xs text-[#e6edf7]">{r.topic}</span>,
            },
            {
              key: 'status',
              header: 'Status',
              render: (r) => {
                const cls =
                  r.status === 'delivered'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : r.status === 'dead_letter'
                      ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                      : 'border-amber-500/35 bg-amber-500/10 text-amber-300';
                return (
                  <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${cls}`}>
                    {r.status}
                  </span>
                );
              },
            },
            {
              key: 'attempts',
              header: 'Attempts',
              align: 'right',
              render: (r) => <span className="tabular-nums">{r.attempts}</span>,
            },
            {
              key: 'error',
              header: 'Last Error',
              render: (r) => (
                <span className="block max-w-[260px] truncate text-xs text-rose-400">
                  {r.last_error || '—'}
                </span>
              ),
            },
            {
              key: 'payload',
              header: 'Payload',
              render: (r) => (
                <button
                  type="button"
                  onClick={() => setInspectRow(r)}
                  className="inline-flex items-center gap-1 font-mono text-xs text-[#38bdf8] hover:underline"
                >
                  <Eye size={12} /> Inspect
                </button>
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
                      label: 'Inspect Payload',
                      icon: <Eye size={13} />,
                      onClick: () => setInspectRow(r),
                    },
                    ...(r.status !== 'delivered'
                      ? [
                          {
                            label: 'Retry',
                            icon: <RotateCcw size={13} />,
                            onClick: () => void retry(r.id),
                          },
                        ]
                      : []),
                  ]}
                />
              ),
            },
          ]}
        />

        <SlideOver
          open={inspectRow !== null}
          title={inspectRow ? `Outbox: ${inspectRow.topic}` : 'Outbox Event'}
          subtitle={inspectRow ? `Status: ${inspectRow.status} · Attempts: ${inspectRow.attempts}` : undefined}
          onClose={() => setInspectRow(null)}
          footer={
            <>
              <button className="btn" onClick={() => setInspectRow(null)}>
                Close
              </button>
              {inspectRow && inspectRow.status !== 'delivered' && (
                <button
                  className="btn btn-primary"
                  onClick={async () => {
                    await retry(String(inspectRow.id));
                    setInspectRow(null);
                  }}
                >
                  <RotateCcw size={14} /> Retry Delivery
                </button>
              )}
            </>
          }
        >
          {inspectRow && (
            <div className="space-y-3 text-xs">
              {inspectRow.last_error && (
                <div>
                  <div className="mb-1 font-semibold text-rose-300">Last Error</div>
                  <pre className="code m-0 border-rose-500/35 text-rose-300">
                    {inspectRow.last_error}
                  </pre>
                </div>
              )}
              <div>
                <div className="mb-1 font-semibold text-[#8a9bb5]">Payload JSON</div>
                <pre className="code m-0">{formatJson(inspectRow.payload_json)}</pre>
              </div>
            </div>
          )}
        </SlideOver>
      </PageCard>
  );
}
