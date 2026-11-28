import { useState } from 'react';
import { Ban, Copy, Lock, Plus, Search, Trash2, Unlock } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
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

  const [{ keys, accounts }, load] = useDashboardData<{
    keys: Array<Record<string, any>>;
    accounts: Array<Record<string, any>>;
  }>(
    `/api/auth?q=${encodeURIComponent(search)}`,
    token,
    { keys: [], accounts: [] },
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

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <div className="card-title" style={{ margin: 0 }}>
            API Keys
          </div>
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
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Prefix</th>
              <th>Role</th>
              <th>Expires</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {keys.length === 0 ? (
              <tr>
                <td colSpan={6} className="kpi-sub">
                  No API keys.
                </td>
              </tr>
            ) : (
              keys.map((k) => {
                const expired = Boolean(k.expiresAt && Number(k.expiresAt) <= Date.now());
                return (
                  <tr key={k.id}>
                    <td>{k.name}</td>
                    <td className="mono">{k.keyPrefix}</td>
                    <td>{k.role}</td>
                    <td className="mono">
                      {k.expiresAt ? new Date(Number(k.expiresAt)).toLocaleDateString() : 'Never'}
                    </td>
                    <td>
                      <span
                        className={`pill ${k.revokedAt || expired ? 'pill-err' : 'pill-ok'}`}
                      >
                        {k.revokedAt ? 'revoked' : expired ? 'expired' : 'active'}
                      </span>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        {!k.revokedAt && (
                          <button className="btn btn-sm" onClick={() => revokeKey(k.id)}>
                            <Ban size={12} /> Revoke
                          </button>
                        )}
                        <button className="btn btn-danger btn-sm" onClick={() => deleteKey(k.id)}>
                          <Trash2 size={12} /> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <div className="card-title" style={{ margin: 0 }}>
            User Accounts ({accounts.length})
          </div>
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
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Email</th>
              <th>Name</th>
              <th>Console Role</th>
              <th>Status</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {accounts.length === 0 ? (
              <tr>
                <td colSpan={6} className="kpi-sub">
                  No user accounts.
                </td>
              </tr>
            ) : (
              accounts.map((a) => {
                const locked = Boolean(a.locked_until && Number(a.locked_until) > Date.now());
                return (
                  <tr key={a.id}>
                    <td>{a.email}</td>
                    <td>{a.display_name || '—'}</td>
                    <td>
                      <select
                        className="select"
                        style={{ padding: '4px 8px', fontSize: 12 }}
                        value={a.console_role || ''}
                        onChange={async (e) => {
                          const consoleRole = e.target.value || null;
                          await apiFetch('/api/auth/users', token, {
                            method: 'POST',
                            body: JSON.stringify({ id: a.id, action: 'setRole', consoleRole }),
                          });
                          await load();
                        }}
                      >
                        <option value="">user</option>
                        <option value="admin">admin</option>
                        <option value="super_admin">super_admin</option>
                      </select>
                    </td>
                    <td>
                      <span className={`pill ${locked ? 'pill-err' : 'pill-ok'}`}>
                        {locked ? 'locked' : 'active'}
                      </span>
                    </td>
                    <td className="mono">{new Date(Number(a.created_at)).toLocaleString()}</td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          className="btn btn-sm"
                          onClick={() => manageUser(a.id, locked ? 'unlock' : 'lock')}
                        >
                          {locked ? <Unlock size={12} /> : <Lock size={12} />}{' '}
                          {locked ? 'Unlock' : 'Lock'}
                        </button>
                        <button
                          className="btn btn-danger btn-sm"
                          onClick={() => manageUser(a.id, 'delete')}
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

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
    </div>
  );
}
