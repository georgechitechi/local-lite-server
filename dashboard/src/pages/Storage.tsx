import { useState } from 'react';
import { FolderArchive, FolderPlus, HardDrive, Trash2 } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { PageCard } from '../components/PageCard';
import { SlideOver } from '../components/SlideOver';

interface BucketRecord {
  name: string;
  visibility: 'public' | 'private';
  createdAt: number;
}

interface FileRecord {
  id: string;
  storage_key: string;
  bucket: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  created_at: number;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function Storage({
  token,
  onError,
  onToast,
}: {
  token: string;
  onError: (msg: string) => void;
  onToast?: (msg: string) => void;
}) {
  const [selectedBucket, setSelectedBucket] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [bucketName, setBucketName] = useState('');
  const [visibility, setVisibility] = useState<'private' | 'public'>('private');

  const query = selectedBucket
    ? `/api/storage?bucket=${encodeURIComponent(selectedBucket)}`
    : '/api/storage';

  const [{ buckets, files, totalFiles, totalBytes }, load] = useDashboardData<{
    buckets: BucketRecord[];
    files: FileRecord[];
    totalFiles: number;
    totalBytes: number;
  }>(
    query,
    token,
    { buckets: [], files: [], totalFiles: 0, totalBytes: 0 },
    'Failed to load storage',
    onError,
  );

  const createBucket = async () => {
    const clean = bucketName.trim().toLowerCase();
    if (!clean) return;
    try {
      await apiFetch('/api/storage', token, {
        method: 'POST',
        body: JSON.stringify({ name: clean, visibility }),
      });
      setShowCreate(false);
      setBucketName('');
      onToast?.(`Bucket "${clean}" saved`);
      await load();
    } catch (e: any) {
      onError(e?.message || 'Failed to save bucket');
    }
  };

  const deleteBucket = async (name: string) => {
    try {
      await apiFetch(`/api/storage?bucket=${encodeURIComponent(name)}`, token, {
        method: 'DELETE',
      });
      if (selectedBucket === name) setSelectedBucket('');
      onToast?.(`Bucket "${name}" deleted`);
      await load();
    } catch (e: any) {
      onError(e?.message || 'Failed to delete bucket');
    }
  };

  const deleteFile = async (key: string) => {
    try {
      await apiFetch(`/api/storage?key=${encodeURIComponent(key)}`, token, {
        method: 'DELETE',
      });
      onToast?.('File deleted');
      await load();
    } catch (e: any) {
      onError(e?.message || 'Failed to delete file');
    }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="kpi-grid">
        <div className="card">
          <div className="card-title">Buckets</div>
          <div className="kpi">{buckets.length}</div>
        </div>
        <div className="card">
          <div className="card-title">Stored Files</div>
          <div className="kpi">{totalFiles}</div>
        </div>
        <div className="card">
          <div className="card-title">Total Size</div>
          <div className="kpi">{formatBytes(totalBytes)}</div>
        </div>
      </div>

      <PageCard
        title={`Storage Buckets (${buckets.length})`}
        icon={<HardDrive size={16} />}
        actions={
          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              setBucketName('');
              setVisibility('private');
              setShowCreate(true);
            }}
          >
            <FolderPlus size={14} /> Create Bucket
          </button>
        }
      >
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Visibility</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {buckets.length === 0 ? (
              <tr>
                <td colSpan={4} className="kpi-sub">
                  No storage buckets configured.
                </td>
              </tr>
            ) : (
              buckets.map((b) => (
                <tr key={b.name}>
                  <td className="mono">{b.name}</td>
                  <td>
                    <span
                      className={`pill ${b.visibility === 'public' ? 'pill-ok' : ''}`}
                    >
                      {b.visibility}
                    </span>
                  </td>
                  <td className="mono">{new Date(b.createdAt).toLocaleString()}</td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          setSelectedBucket(selectedBucket === b.name ? '' : b.name)
                        }
                      >
                        {selectedBucket === b.name ? 'Show All' : 'Filter Files'}
                      </button>
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() => void deleteBucket(b.name)}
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
      </PageCard>

      <PageCard
        title={`Files (${files.length})`}
        subtitle={selectedBucket ? `Filtered by bucket: ${selectedBucket}` : 'All buckets'}
        icon={<FolderArchive size={16} />}
        actions={
          selectedBucket ? (
            <button className="btn btn-sm" onClick={() => setSelectedBucket('')}>
              Show All Buckets
            </button>
          ) : undefined
        }
      >
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Bucket</th>
              <th>Type</th>
              <th>Size</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {files.length === 0 ? (
              <tr>
                <td colSpan={5} className="kpi-sub">
                  No files found.
                </td>
              </tr>
            ) : (
              files.map((f) => (
                <tr key={f.id}>
                  <td className="mono">{f.name}</td>
                  <td>{f.bucket}</td>
                  <td className="mono">{f.mime_type}</td>
                  <td className="mono">{formatBytes(Number(f.size_bytes))}</td>
                  <td>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => void deleteFile(f.storage_key)}
                    >
                      <Trash2 size={12} /> Delete
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </PageCard>

      <SlideOver
        open={showCreate}
        title="Create Storage Bucket"
        subtitle="Configure a bucket for file uploads"
        onClose={() => setShowCreate(false)}
        footer={
          <>
            <button className="btn" onClick={() => setShowCreate(false)}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              disabled={!bucketName.trim()}
              onClick={createBucket}
            >
              Save Bucket
            </button>
          </>
        }
      >
        <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
          <span className="kpi-sub">Bucket Name (a-z, 0-9, -, _)</span>
          <input
            className="input"
            autoFocus
            value={bucketName}
            onChange={(e) => setBucketName(e.target.value.toLowerCase())}
            placeholder="e.g. avatars"
          />
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
          <span className="kpi-sub">Visibility</span>
          <select
            className="select"
            value={visibility}
            onChange={(e) =>
              setVisibility(e.target.value as 'private' | 'public')
            }
          >
            <option value="private">private</option>
            <option value="public">public</option>
          </select>
        </label>
      </SlideOver>
    </div>
  );
}
