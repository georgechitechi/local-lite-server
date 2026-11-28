import { useState } from 'react';
import { Ban, Copy, Lock, Plus, Search, Trash2, Unlock } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';

export function AuthKeys({
  token,
  onError,
}: {
  token: string;
  onError: (msg: string) => void;
}) {
  const [name, setName] = useState('');
  const [role, setRole] = useState<'admin' | 'user'>('admin');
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
    const res = await apiFetch<{ key: string }>('/api/keys', token, {
      method: 'POST',
      body: JSON.stringify({ name: name.trim(), role }),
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
        <div className="card-title">API Keys</div>
        <div className="row">
          <input
            className="input"
            style={{ width: 220 }}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Key name (e.g. Mobile Sync)"
          />
          <select
            className="select"
            value={role}
            onChange={(e) => setRole(e.target.value as 'admin' | 'user')}
          >
            <option value="admin">admin</option>
            <option value="user">user</option>
          </select>
          <button className="btn btn-primary" onClick={createKey}>
            <Plus size={14} /> Create
          </button>
        </div>
        {createdKey && (
          <div className="row" style={{ marginBottom: 12, justifyContent: 'space-between' }}>
            <pre className="code" style={{ margin: 0, flex: 1 }}>
              Save this key now (shown once): {createdKey}
            </pre>
            <button
              className="btn btn-sm"
              onClick={() => void navigator.clipboard?.writeText(createdKey)}
            >
              <Copy size={13} /> Copy
            </button>
          </div>
        )}
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Prefix</th>
              <th>Role</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {keys.length === 0 ? (
              <tr>
                <td colSpan={5} className="kpi-sub">
                  No API keys.
                </td>
              </tr>
            ) : (
              keys.map((k) => (
                <tr key={k.id}>
                  <td>{k.name}</td>
                  <td className="mono">{k.keyPrefix}</td>
                  <td>{k.role}</td>
                  <td>
                    <span className={`pill ${k.revokedAt ? 'pill-err' : 'pill-ok'}`}>
                      {k.revokedAt ? 'revoked' : 'active'}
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
              ))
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
              <th>Status</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {accounts.length === 0 ? (
              <tr>
                <td colSpan={5} className="kpi-sub">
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
    </div>
  );
}
