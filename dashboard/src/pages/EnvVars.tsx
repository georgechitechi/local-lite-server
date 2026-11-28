import { useState } from 'react';
import { Lock, Pencil, Plus, Sliders, Trash2 } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';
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
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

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
    <PageCard
      title={`Environment Variables (${vars.length})`}
      subtitle="Runtime overrides stored in _lls_env_vars"
      icon={<Sliders size={16} />}
      actions={
        <button className="btn btn-primary btn-sm" onClick={openCreate}>
          <Plus size={14} /> Add Variable
        </button>
      }
    >
      <DataTable
        rows={vars}
        rowKey={(v) => v.key}
        defaultPageSize={10}
        emptyTitle="No runtime environment overrides"
        emptyDescription="Add a variable to apply and persist runtime config."
        columns={[
          {
            key: 'key',
            header: 'Key',
            render: (v) => <span className="font-mono text-xs">{v.key}</span>,
          },
          {
            key: 'value',
            header: 'Value',
            render: (v) =>
              v.isSecret ? (
                <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#8a9bb5]">
                  <Lock size={12} /> {v.value}
                </span>
              ) : (
                <span className="font-mono text-xs">{v.value}</span>
              ),
          },
          {
            key: 'updated',
            header: 'Updated',
            render: (v) => (
              <span className="font-mono text-xs text-[#8a9bb5]">
                {new Date(v.updatedAt).toLocaleString()}
              </span>
            ),
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (v) => (
              <div className="inline-flex items-center gap-1.5">
                <button className="btn btn-sm" onClick={() => openEdit(v)}>
                  <Pencil size={12} /> Edit
                </button>
                <button
                  className="btn btn-danger btn-sm"
                  onClick={() => setConfirmKey(v.key)}
                >
                  <Trash2 size={12} /> Delete
                </button>
              </div>
            ),
          },
        ]}
      />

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

      <ConfirmDialog
        open={confirmKey !== null}
        title="Delete Environment Variable"
        description={`Remove "${confirmKey}" from _lls_env_vars?`}
        onCancel={() => setConfirmKey(null)}
        onConfirm={async () => {
          if (confirmKey) {
            await deleteVar(confirmKey);
            setConfirmKey(null);
          }
        }}
      />
    </PageCard>
  );
}
