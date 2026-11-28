import { useState } from 'react';
import { Download, HardDrive, Plus, Trash2 } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';

interface BackupRecord {
  id: string;
  userId: string;
  fileName: string;
  status: string;
  sizeBytes: number;
  recordCount: number;
  createdAt: number;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/backups?file=${encodeURIComponent(fileName)}`, {
        credentials: 'include',
        headers,
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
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
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
        <div className="row" style={{ gap: 8 }}>
          <HardDrive size={16} />
          <div className="card-title" style={{ margin: 0 }}>
            Database Backups ({backups.length})
          </div>
        </div>
        <button
          className="btn btn-primary btn-sm"
          disabled={creating}
          onClick={createBackup}
        >
          <Plus size={14} /> {creating ? 'Creating...' : 'Create Backup'}
        </button>
      </div>

      <table className="table">
        <thead>
          <tr>
            <th>File</th>
            <th>Records</th>
            <th>Size</th>
            <th>Status</th>
            <th>Created</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {backups.length === 0 ? (
            <tr>
              <td colSpan={6} className="kpi-sub">
                No backups created yet.
              </td>
            </tr>
          ) : (
            backups.map((b) => (
              <tr key={b.id}>
                <td className="mono">{b.fileName}</td>
                <td>{b.recordCount}</td>
                <td className="mono">{formatBytes(b.sizeBytes)}</td>
                <td>
                  <span className="pill pill-ok">{b.status}</span>
                </td>
                <td className="mono">{new Date(b.createdAt).toLocaleString()}</td>
                <td>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => void downloadBackup(b.fileName)}
                    >
                      <Download size={12} /> Download
                    </button>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => void deleteBackup(b.fileName)}
                    >
                      <Trash2 size={12} /> Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
