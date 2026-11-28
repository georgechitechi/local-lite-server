import { useState } from 'react';
import { Download, HardDrive, Plus, Trash2 } from 'lucide-react';
import { apiFetch, downloadWithAuth, formatBytes, useDashboardData } from '../api';
import { ActionMenu } from '../components/ActionMenu';
import { DataTable } from '../components/DataTable';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageCard } from '../components/PageCard';

interface BackupRecord {
  id: string;
  userId: string;
  fileName: string;
  status: string;
  sizeBytes: number;
  recordCount: number;
  createdAt: number;
}

export function Backups({
  token,
  onError,
  onToast,
}: {
  token: string;
  onError: (msg: string) => void;
  onToast?: (msg: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [confirmFile, setConfirmFile] = useState<string | null>(null);

  const [{ backups }, load] = useDashboardData<{ backups: BackupRecord[] }>(
    '/api/backups',
    token,
    { backups: [] },
    'Failed to load backups',
    onError,
  );

  const createBackup = async () => {
    setCreating(true);
    try {
      await apiFetch('/api/backups', token, { method: 'POST' });
      onToast?.('Backup created');
      await load();
    } catch (e: any) {
      onError(e?.message || 'Backup failed');
    } finally {
      setCreating(false);
    }
  };

  const downloadBackup = async (fileName: string) => {
    try {
      await downloadWithAuth(`/api/backups?file=${encodeURIComponent(fileName)}`, token, fileName);
    } catch (e: any) {
      onError(e?.message || 'Download failed');
    }
  };

  const deleteBackup = async (fileName: string) => {
    try {
      await apiFetch(`/api/backups?file=${encodeURIComponent(fileName)}`, token, {
        method: 'DELETE',
      });
      onToast?.('Backup deleted');
      await load();
    } catch (e: any) {
      onError(e?.message || 'Delete failed');
    }
  };

  return (
    <PageCard
      title={`Database Backups (${backups.length})`}
      subtitle="Exported JSON snapshots of all schema tables"
      icon={<HardDrive size={16} />}
      actions={
        <button
          className="btn btn-primary btn-sm"
          disabled={creating}
          onClick={createBackup}
        >
          <Plus size={14} /> {creating ? 'Creating...' : 'Create Backup'}
        </button>
      }
    >
      <DataTable
        rows={backups}
        rowKey={(b) => b.id}
        defaultPageSize={10}
        emptyTitle="No backups created yet"
        emptyDescription="Click Create Backup to export a full JSON snapshot."
        columns={[
          {
            key: 'fileName',
            header: 'File',
            render: (b) => <span className="font-mono text-xs">{b.fileName}</span>,
          },
          {
            key: 'records',
            header: 'Records',
            align: 'right',
            render: (b) => <span className="tabular-nums">{b.recordCount.toLocaleString()}</span>,
          },
          {
            key: 'size',
            header: 'Size',
            align: 'right',
            render: (b) => (
              <span className="font-mono text-xs text-[#8a9bb5]">{formatBytes(b.sizeBytes)}</span>
            ),
          },
          {
            key: 'status',
            header: 'Status',
            render: (b) => (
              <span className="inline-flex rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                {b.status}
              </span>
            ),
          },
          {
            key: 'created',
            header: 'Created',
            render: (b) => (
              <span className="font-mono text-xs text-[#8a9bb5]">
                {new Date(b.createdAt).toLocaleString()}
              </span>
            ),
          },
          {
            key: 'actions',
            header: '',
            align: 'right',
            render: (b) => (
              <ActionMenu
                items={[
                  {
                    label: 'Download',
                    icon: <Download size={13} />,
                    onClick: () => void downloadBackup(b.fileName),
                  },
                  {
                    label: 'Delete',
                    icon: <Trash2 size={13} />,
                    danger: true,
                    onClick: () => setConfirmFile(b.fileName),
                  },
                ]}
              />
            ),
          },
        ]}
      />

      <ConfirmDialog
        open={confirmFile !== null}
        title="Delete Backup"
        description={`Permanently delete backup "${confirmFile}" from disk and database?`}
        onCancel={() => setConfirmFile(null)}
        onConfirm={async () => {
          if (confirmFile) {
            await deleteBackup(confirmFile);
            setConfirmFile(null);
          }
        }}
      />
    </PageCard>
  );
}
