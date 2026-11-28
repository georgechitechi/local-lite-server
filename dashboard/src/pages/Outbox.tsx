import { useState } from 'react';
import { MailCheck, RotateCcw, Trash2 } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { ActionMenu } from '../components/ActionMenu';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';

export function Outbox({
  token,
  onError,
}: {
  token: string;
  onError: (msg: string) => void;
}) {
  const [status, setStatus] = useState('all');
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

  return (
    <PageCard
      title={`Outbox Queue (${rows.length})`}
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
            render: (r) => <span className="font-mono text-xs">{r.topic}</span>,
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
              <span className="text-xs text-rose-400">{r.last_error || '—'}</span>
            ),
          },
          {
            key: 'payload',
            header: 'Payload',
            render: (r) => (
              <pre className="code m-0 max-h-24 overflow-auto text-[11px]">
                {r.payload_json}
              </pre>
            ),
          },
          {
            key: 'actions',
            header: '',
            align: 'right',
            render: (r) =>
              r.status !== 'delivered' ? (
                <ActionMenu
                  items={[
                    {
                      label: 'Retry',
                      icon: <RotateCcw size={13} />,
                      onClick: () => void retry(r.id),
                    },
                  ]}
                />
              ) : null,
          },
        ]}
      />
    </PageCard>
  );
}
