import { useState } from 'react';
import { Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { SlideOver } from '../components/SlideOver';

interface EnvVarRecord {
  key: string;
  value: string;
  isSecret: boolean;
  updatedAt: number;
}

export function EnvVars({
  token,
  onError,
  onToast,
}: {
  token: string;
  onError: (msg: string) => void;
  onToast?: (msg: string) => void;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [valueInput, setValueInput] = useState('');
  const [isSecret, setIsSecret] = useState(false);

  const [{ vars }, load] = useDashboardData<{ vars: EnvVarRecord[] }>(
    '/api/env',
    token,
    { vars: [] },
    'Failed to load environment variables',
    onError,
  );

  const openCreate = () => {
    setEditingKey(null);
    setKeyInput('');
    setValueInput('');
    setIsSecret(false);
    setDrawerOpen(true);
  };

  const openEdit = (v: EnvVarRecord) => {
    setEditingKey(v.key);
    setKeyInput(v.key);
    setValueInput(v.isSecret ? '' : v.value);
    setIsSecret(v.isSecret);
    setDrawerOpen(true);
  };

  const saveVar = async () => {
    const cleanKey = keyInput.trim().toUpperCase();
    if (!cleanKey) return;
    try {
      await apiFetch('/api/env', token, {
        method: 'POST',
        body: JSON.stringify({ key: cleanKey, value: valueInput, isSecret }),
      });
      setDrawerOpen(false);
      onToast?.(`Saved ${cleanKey}`);
      await load();
    } catch (e: any) {
      onError(e?.message || 'Failed to save variable');
    }
  };

  const deleteVar = async (key: string) => {
    try {
      await apiFetch(`/api/env?key=${encodeURIComponent(key)}`, token, {
        method: 'DELETE',
      });
      onToast?.(`Deleted ${key}`);
      await load();
    } catch (e: any) {
      onError(e?.message || 'Failed to delete variable');
    }
  };

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
        <div className="card-title" style={{ margin: 0 }}>
          Environment Variables ({vars.length})
        </div>
        <button className="btn btn-primary btn-sm" onClick={openCreate}>
          <Plus size={14} /> Add Variable
        </button>
      </div>

      <table className="table">
        <thead>
          <tr>
            <th>Key</th>
            <th>Value</th>
            <th>Updated</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {vars.length === 0 ? (
            <tr>
              <td colSpan={4} className="kpi-sub">
                No runtime environment overrides saved.
              </td>
            </tr>
          ) : (
            vars.map((v) => (
              <tr key={v.key}>
                <td className="mono">{v.key}</td>
                <td className="mono">
                  {v.isSecret ? (
                    <span className="row" style={{ gap: 6 }}>
                      <Lock size={12} /> {v.value}
                    </span>
                  ) : (
                    v.value
                  )}
                </td>
                <td className="mono">{new Date(v.updatedAt).toLocaleString()}</td>
                <td>
                  <div className="row" style={{ gap: 6 }}>
                    <button className="btn btn-sm" onClick={() => openEdit(v)}>
                      <Pencil size={12} /> Edit
                    </button>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => void deleteVar(v.key)}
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

      <SlideOver
        open={drawerOpen}
        title={editingKey ? `Edit ${editingKey}` : 'Add Environment Variable'}
        subtitle="Persisted in _lls_env_vars and applied to runtime"
        onClose={() => setDrawerOpen(false)}
        footer={
          <>
            <button className="btn" onClick={() => setDrawerOpen(false)}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              disabled={!keyInput.trim()}
              onClick={saveVar}
            >
              Save Variable
            </button>
          </>
        }
      >
        <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
          <span className="kpi-sub">Key (UPPER_SNAKE_CASE)</span>
          <input
            className="input"
            autoFocus={!editingKey}
            disabled={Boolean(editingKey)}
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value.toUpperCase())}
            placeholder="e.g. WEBHOOK_SECRET"
          />
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
          <span className="kpi-sub">Value</span>
          <textarea
            className="textarea"
            rows={4}
            autoFocus={Boolean(editingKey)}
            value={valueInput}
            onChange={(e) => setValueInput(e.target.value)}
            placeholder={
              editingKey && isSecret ? 'Enter new secret value...' : 'Variable value'
            }
          />
        </label>
        <label className="row" style={{ cursor: 'pointer', fontSize: 13 }}>
          <input
            type="checkbox"
            checked={isSecret}
            onChange={(e) => setIsSecret(e.target.checked)}
          />
          Mask value as secret
        </label>
      </SlideOver>
    </div>
  );
}
