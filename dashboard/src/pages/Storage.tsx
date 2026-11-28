import { useState } from 'react';
import { FolderArchive, FolderPlus, HardDrive, Trash2 } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { DataTable } from '../components/DataTable';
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
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [showCreate, setShowCreate] = useState(false);
  const [bucketName, setBucketName] = useState('');
  const [visibility, setVisibility] = useState<'private' | 'public'>('private');

  const query = `/api/storage?limit=${pageSize}&offset=${page * pageSize}${
    selectedBucket ? `&bucket=${encodeURIComponent(selectedBucket)}` : ''
  }`;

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
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#1f2b40] bg-[#111927] p-4">
          <div className="text-xs font-medium text-[#8a9bb5]">Buckets</div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#e6edf7]">
            {buckets.length}
          </div>
        </div>
        <div className="rounded-2xl border border-[#1f2b40] bg-[#111927] p-4">
          <div className="text-xs font-medium text-[#8a9bb5]">Stored Files</div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#e6edf7]">
            {totalFiles}
          </div>
        </div>
        <div className="rounded-2xl border border-[#1f2b40] bg-[#111927] p-4">
          <div className="text-xs font-medium text-[#8a9bb5]">Total Size</div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#e6edf7]">
            {formatBytes(totalBytes)}
          </div>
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
        <DataTable
          rows={buckets}
          rowKey={(b) => b.name}
          defaultPageSize={10}
          emptyTitle="No storage buckets configured"
          emptyDescription="Create a bucket to organize uploaded files."
          columns={[
            {
              key: 'name',
              header: 'Name',
              render: (b) => <span className="font-mono text-xs">{b.name}</span>,
            },
            {
              key: 'visibility',
              header: 'Visibility',
              render: (b) => (
                <span
                  className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    b.visibility === 'public'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                      : 'border-[#1f2b40] bg-[#0c121e] text-[#8a9bb5]'
                  }`}
                >
                  {b.visibility}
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
              header: 'Actions',
              align: 'right',
              render: (b) => (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setSelectedBucket(selectedBucket === b.name ? '' : b.name);
                      setPage(0);
                    }}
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
              ),
            },
          ]}
        />
      </PageCard>

      <PageCard
        title={`Files (${totalFiles})`}
        subtitle={selectedBucket ? `Filtered by bucket: ${selectedBucket}` : 'All buckets'}
        icon={<FolderArchive size={16} />}
        actions={
          selectedBucket ? (
            <button
              className="btn btn-sm"
              onClick={() => {
                setSelectedBucket('');
                setPage(0);
              }}
            >
              Show All Buckets
            </button>
          ) : undefined
        }
      >
        <DataTable
          rows={files}
          rowKey={(f) => String(f.id)}
          page={page}
          pageSize={pageSize}
          total={totalFiles}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(0);
          }}
          emptyTitle="No files found"
          emptyDescription="Uploaded files will appear here."
          columns={[
            {
              key: 'name',
              header: 'Name',
              render: (f) => <span className="font-mono text-xs">{f.name}</span>,
            },
            {
              key: 'bucket',
              header: 'Bucket',
              render: (f) => <span className="text-xs">{f.bucket}</span>,
            },
            {
              key: 'mime',
              header: 'Type',
              render: (f) => <span className="font-mono text-xs text-[#8a9bb5]">{f.mime_type}</span>,
            },
            {
              key: 'size',
              header: 'Size',
              align: 'right',
              render: (f) => (
                <span className="font-mono text-xs text-[#8a9bb5]">
                  {formatBytes(Number(f.size_bytes))}
                </span>
              ),
            },
            {
              key: 'actions',
              header: 'Actions',
              align: 'right',
              render: (f) => (
                <button
                  className="btn btn-danger btn-sm"
                  onClick={() => void deleteFile(f.storage_key)}
                >
                  <Trash2 size={12} /> Delete
                </button>
              ),
            },
          ]}
        />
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
