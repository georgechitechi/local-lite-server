import { useMemo, useState } from 'react';
import { Lock, Pencil, Plus, Search, Sliders, Trash2 } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { ActionMenu } from '../components/ActionMenu';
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
  const [search, setSearch] = useState('');

  const [{ vars }, load] = useDashboardData<{ vars: EnvVarRecord[] }>(
    '/api/env',
    token,
    { vars: [] },
    'Failed to load environment variables',
    onError,
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vars;
    return vars.filter((v) => v.key.toLowerCase().includes(q));
  }, [vars, search]);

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
      title={`Environment Variables (${filtered.length})`}
        subtitle="Runtime environment overrides"
        icon={<Sliders size={16} />}
        actions={
          <>
            <div className="relative">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8a9bb5]"
              />
              <input
                className="input pl-8"
                style={{ width: 200 }}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by key..."
              />
            </div>
            <button className="btn btn-primary btn-sm" onClick={openCreate}>
              <Plus size={14} /> Add Variable
            </button>
          </>
        }
      >
        <DataTable
          rows={filtered}
          rowKey={(v) => v.key}
          defaultPageSize={10}
          emptyTitle="No runtime environment overrides"
          emptyDescription="Add a variable to apply and persist runtime config."
          columns={[
            {
              key: 'key',
              header: 'Key',
              render: (v) => <span className="font-mono text-xs text-[#38bdf8]">{v.key}</span>,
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
              header: '',
              align: 'right',
              render: (v) => (
                <ActionMenu
                  items={[
                    { label: 'Edit', icon: <Pencil size={13} />, onClick: () => openEdit(v) },
                    {
                      label: 'Delete',
                      icon: <Trash2 size={13} />,
                      danger: true,
                      onClick: () => setConfirmKey(v.key),
                    },
                  ]}
                />
              ),
            },
          ]}
        />

        <SlideOver
          open={drawerOpen}
          title={editingKey ? `Edit ${editingKey}` : 'Add Environment Variable'}
          subtitle="Saved and applied to runtime configuration"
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
          <div className="space-y-3 text-xs">
            <label className="grid gap-1.5">
              <span className="text-[#8a9bb5]">Key (UPPER_SNAKE_CASE)</span>
              <input
                className="input font-mono"
                autoFocus={!editingKey}
                disabled={Boolean(editingKey)}
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value.toUpperCase())}
                placeholder="e.g. WEBHOOK_SECRET"
              />
            </label>
            <label className="grid gap-1.5">
              <span className="text-[#8a9bb5]">Value</span>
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
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#1f2b40] bg-[#0c121e]/70 px-3.5 py-2.5">
              <div>
                <div className="font-medium text-[#e6edf7]">Mask value as secret</div>
                <div className="mt-0.5 text-[#8a9bb5]">Hides plaintext value in dashboard listings</div>
              </div>
              <input
                type="checkbox"
                checked={isSecret}
                onChange={(e) => setIsSecret(e.target.checked)}
              />
            </label>
          </div>
        </SlideOver>

        <ConfirmDialog
          open={confirmKey !== null}
          title="Delete Environment Variable"
          description={`Remove "${confirmKey}" from runtime environment variables?`}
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
