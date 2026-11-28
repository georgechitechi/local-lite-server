import { useState } from 'react';
import { Ban, Check, Copy, KeyRound, Lock, Plus, Search, Trash2, Unlock, Users, X } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { ActionMenu } from '../components/ActionMenu';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';
import { SlideOver } from '../components/SlideOver';

export function AuthKeys({
  token,
  onError,
}: {
  token: string;
  onError: (msg: string) => void;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState<'admin' | 'user'>('admin');
  const [expiryDays, setExpiryDays] = useState<string>('30');
  const [createdKey, setCreatedKey] = useState('');
  const [search, setSearch] = useState('');
  const [confirmTarget, setConfirmTarget] = useState<{
    type: 'key' | 'user';
    id: string;
    label: string;
  } | null>(null);

  const [{ keys, accounts, keyRequests }, load] = useDashboardData<{
    keys: Array<Record<string, any>>;
    accounts: Array<Record<string, any>>;
    keyRequests: Array<Record<string, any>>;
  }>(
    `/api/auth?q=${encodeURIComponent(search)}`,
    token,
    { keys: [], accounts: [], keyRequests: [] },
    'Failed to load auth data',
    onError,
  );

  const createKey = async () => {
    if (!name.trim()) return;
    const days = Number(expiryDays);
    const res = await apiFetch<{ key: string }>('/api/keys', token, {
      method: 'POST',
      body: JSON.stringify({
        name: name.trim(),
        role,
        expiresInDays: Number.isFinite(days) && days > 0 ? days : null,
      }),
    });
    setCreatedKey(res.key);
    setName('');
    await load();
  };

  const revokeKey = async (id: string) => {
    await apiFetch(`/api/keys/${id}/revoke`, token, { method: 'POST' });
    await load();
  };

  const deleteKey = async (id: string) => {
    await apiFetch(`/api/keys/${id}`, token, { method: 'DELETE' });
    await load();
  };

  const manageUser = async (id: string, action: 'lock' | 'unlock' | 'delete') => {
    await apiFetch('/api/auth/users', token, {
      method: 'POST',
      body: JSON.stringify({ id, action }),
    });
    await load();
  };

  const reviewRequest = async (id: string, decision: 'approve' | 'reject') => {
    await apiFetch(`/api/key-requests/${id}/${decision}`, token, {
      method: 'POST',
      body: JSON.stringify(decision === 'approve' ? { expiresInDays: 30 } : {}),
    });
    await load();
  };

  return (
    <div className="space-y-4">
      <PageCard
        title={`API Keys (${keys.length})`}
        icon={<KeyRound size={16} />}
        actions={
          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              setCreatedKey('');
              setName('');
              setRole('admin');
              setExpiryDays('30');
              setShowCreate(true);
            }}
          >
            <Plus size={14} /> Create API Key
          </button>
        }
      >
        <DataTable
          rows={keys}
          rowKey={(k) => String(k.id)}
          defaultPageSize={10}
          emptyTitle="No API keys"
          emptyDescription="Create an API key to authenticate clients or services."
          columns={[
            {
              key: 'name',
              header: 'Name',
              render: (k) => <span className="font-medium">{k.name}</span>,
            },
            {
              key: 'prefix',
              header: 'Prefix',
              render: (k) => <span className="font-mono text-xs text-[#8a9bb5]">{k.keyPrefix}</span>,
            },
            {
              key: 'role',
              header: 'Role',
              render: (k) => (
                <span className="inline-flex rounded-full border border-[#1f2b40] bg-[#0c121e] px-2.5 py-0.5 text-xs">
                  {k.role}
                </span>
              ),
            },
            {
              key: 'expires',
              header: 'Expires',
              render: (k) => (
                <span className="font-mono text-xs text-[#8a9bb5]">
                  {k.expiresAt ? new Date(Number(k.expiresAt)).toLocaleDateString() : 'Never'}
                </span>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (k) => {
                const expired = Boolean(k.expiresAt && Number(k.expiresAt) <= Date.now());
                const bad = Boolean(k.revokedAt || expired);
                return (
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                      bad
                        ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                        : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    }`}
                  >
                    {k.revokedAt ? 'revoked' : expired ? 'expired' : 'active'}
                  </span>
                );
              },
            },
            {
              key: 'actions',
              header: '',
              align: 'right',
              render: (k) => (
                <ActionMenu
                  items={[
                    ...(!k.revokedAt
                      ? [
                          {
                            label: 'Revoke',
                            icon: <Ban size={13} />,
                            onClick: () => void revokeKey(k.id),
                          },
                        ]
                      : []),
                    {
                      label: 'Delete',
                      icon: <Trash2 size={13} />,
                      danger: true,
                      onClick: () =>
                        setConfirmTarget({ type: 'key', id: String(k.id), label: String(k.name) }),
                    },
                  ]}
                />
              ),
            },
          ]}
        />
      </PageCard>

      <PageCard
        title={`Key Requests (${keyRequests.filter((r) => r.status === 'pending').length} pending)`}
        icon={<KeyRound size={16} />}
      >
        <DataTable
          rows={keyRequests}
          rowKey={(r) => String(r.id)}
          defaultPageSize={10}
          emptyTitle="No key requests"
          emptyDescription="Registered users can request project-scoped API keys via POST /auth/api-keys/request."
          columns={[
            {
              key: 'user',
              header: 'User',
              render: (r) => <span className="font-mono text-xs">{r.userEmail}</span>,
            },
            {
              key: 'name',
              header: 'Key Name',
              render: (r) => (
                <div>
                  <div className="font-medium">{r.name}</div>
                  {r.note && <div className="text-xs text-[#8a9bb5]">{r.note}</div>}
                </div>
              ),
            },
            {
              key: 'project',
              header: 'Project',
              render: (r) => <span className="font-mono text-xs text-[#8a9bb5]">{r.projectId || 'default'}</span>,
            },
            {
              key: 'status',
              header: 'Status',
              render: (r) => {
                const cls =
                  r.status === 'approved'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : r.status === 'rejected'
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
              key: 'actions',
              header: '',
              align: 'right',
              render: (r) =>
                r.status === 'pending' ? (
                  <div className="flex justify-end gap-1.5">
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={() => reviewRequest(String(r.id), 'approve')}
                    >
                      <Check size={13} /> Approve
                    </button>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => reviewRequest(String(r.id), 'reject')}
                    >
                      <X size={13} /> Reject
                    </button>
                  </div>
                ) : (
                  <span className="font-mono text-xs text-[#64748b]">{r.keyPrefix || '—'}</span>
                ),
            },
          ]}
        />
      </PageCard>

      <PageCard
        title={`User Accounts (${accounts.length})`}
        icon={<Users size={16} />}
        actions={
          <div className="row" style={{ gap: 6 }}>
            <Search size={14} />
            <input
              className="input"
              style={{ width: 220 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search email or name..."
            />
          </div>
        }
      >
        <DataTable
          rows={accounts}
          rowKey={(a) => String(a.id)}
          defaultPageSize={10}
          emptyTitle="No user accounts"
          emptyDescription="Accounts signed up via /auth or console appear here."
          columns={[
            {
              key: 'email',
              header: 'Email',
              render: (a) => <span className="font-mono text-xs">{a.email}</span>,
            },
            {
              key: 'name',
              header: 'Name',
              render: (a) => <span>{a.display_name || '—'}</span>,
            },
            {
              key: 'consoleRole',
              header: 'Console Role',
              render: (a) => {
                const role = a.console_role || 'user';
                const cls =
                  role === 'super_admin'
                    ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-300'
                    : role === 'admin'
                      ? 'border-sky-500/35 bg-sky-500/10 text-sky-300'
                      : 'border-[#2b3b55] bg-[#162033] text-[#8a9bb5]';
                return (
                  <span className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${cls}`}>
                    {role}
                  </span>
                );
              },
            },
            {
              key: 'status',
              header: 'Status',
              render: (a) => {
                const locked = Boolean(a.locked_until && Number(a.locked_until) > Date.now());
                return (
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                      locked
                        ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                        : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    }`}
                  >
                    {locked ? 'locked' : 'active'}
                  </span>
                );
              },
            },
            {
              key: 'created',
              header: 'Created',
              render: (a) => (
                <span className="font-mono text-xs text-[#8a9bb5]">
                  {new Date(Number(a.created_at)).toLocaleString()}
                </span>
              ),
            },
            {
              key: 'actions',
              header: '',
              align: 'right',
              render: (a) => {
                const locked = Boolean(a.locked_until && Number(a.locked_until) > Date.now());
                return (
                  <ActionMenu
                    items={[
                      {
                        label: locked ? 'Unlock' : 'Lock',
                        icon: locked ? <Unlock size={13} /> : <Lock size={13} />,
                        onClick: () => void manageUser(a.id, locked ? 'unlock' : 'lock'),
                      },
                      {
                        label: 'Delete',
                        icon: <Trash2 size={13} />,
                        danger: true,
                        onClick: () =>
                          setConfirmTarget({
                            type: 'user',
                            id: String(a.id),
                            label: String(a.email),
                          }),
                      },
                    ]}
                  />
                );
              },
            },
          ]}
        />
      </PageCard>

      <SlideOver
        open={showCreate}
        title="Create API Key"
        subtitle="Generate a scoped key for clients or services"
        onClose={() => setShowCreate(false)}
        footer={
          createdKey ? (
            <button className="btn btn-primary" onClick={() => setShowCreate(false)}>
              Done
            </button>
          ) : (
            <>
              <button className="btn" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={!name.trim()} onClick={createKey}>
                <Plus size={14} /> Create Key
              </button>
            </>
          )
        }
      >
        {createdKey ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="kpi-sub">
              Save this key now — it will not be shown again:
            </div>
            <pre className="code" style={{ margin: 0, wordBreak: 'break-all' }}>
              {createdKey}
            </pre>
            <button
              className="btn"
              onClick={() => void navigator.clipboard?.writeText(createdKey)}
            >
              <Copy size={14} /> Copy to Clipboard
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              <span className="kpi-sub">Key Name</span>
              <input
                className="input"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Mobile Sync"
              />
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              <span className="kpi-sub">Role</span>
              <select
                className="select"
                value={role}
                onChange={(e) => setRole(e.target.value as 'admin' | 'user')}
              >
                <option value="admin">admin</option>
                <option value="user">user</option>
              </select>
            </label>
            <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
              <span className="kpi-sub">Expiration</span>
              <select
                className="select"
                value={expiryDays}
                onChange={(e) => setExpiryDays(e.target.value)}
              >
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="365">1 year</option>
                <option value="">Never</option>
              </select>
            </label>
          </div>
        )}
      </SlideOver>

      <ConfirmDialog
        open={confirmTarget !== null}
        title={confirmTarget?.type === 'key' ? 'Delete API Key' : 'Delete User Account'}
        description={`Permanently delete ${confirmTarget?.type === 'key' ? 'API key' : 'user'} "${confirmTarget?.label}"? This action cannot be undone.`}
        onCancel={() => setConfirmTarget(null)}
        onConfirm={async () => {
          if (!confirmTarget) return;
          if (confirmTarget.type === 'key') await deleteKey(confirmTarget.id);
          else await manageUser(confirmTarget.id, 'delete');
          setConfirmTarget(null);
        }}
      />
    </div>
  );
}
