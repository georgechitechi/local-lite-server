import { useMemo, useState } from 'react';
import { Clock, Eye, Pencil, Play, Plus, Search, Trash2 } from 'lucide-react';
import { apiFetch, useDashboardData, type StatsPayload } from '../api';
import { ActionMenu } from '../components/ActionMenu';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';
import { SlideOver } from '../components/SlideOver';

interface CronRow {
  name: string;
  schedule: string;
  enabled: boolean;
  source: 'code' | 'custom';
  commandName: string | null;
  commandArgs: string | null;
  nextRunAt: number;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastError: string | null;
}

const SCHEDULE_PRESETS = [
  { label: 'Every min', value: '* * * * *' },
  { label: 'Every 5m', value: '*/5 * * * *' },
  { label: 'Hourly', value: '0 * * * *' },
  { label: 'Daily', value: '0 0 * * *' },
];

export function Crons({
  token,
  onError,
  stats,
  onToast,
}: {
  token: string;
  onError: (msg: string) => void;
  stats?: StatsPayload | null;
  onToast?: (msg: string) => void;
}) {
  const [inspectJob, setInspectJob] = useState<CronRow | null>(null);
  const [search, setSearch] = useState('');

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<CronRow | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [scheduleInput, setScheduleInput] = useState('*/5 * * * *');
  const [enabledInput, setEnabledInput] = useState(true);
  const [commandInput, setCommandInput] = useState('');
  const [argsInput, setArgsInput] = useState('{}');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const commands = stats?.commands ?? [];

  const [{ rows }, load] = useDashboardData<{ rows: CronRow[] }>(
    '/api/crons',
    token,
    { rows: [] },
    'Failed to load scheduled jobs',
    onError,
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.schedule.toLowerCase().includes(q) ||
        (r.commandName ?? '').toLowerCase().includes(q),
    );
  }, [rows, search]);

  const openCreate = () => {
    setEditingJob(null);
    setNameInput('');
    setScheduleInput('*/5 * * * *');
    setEnabledInput(true);
    setCommandInput(commands[0]?.name ?? '');
    setArgsInput('{}');
    setEditorOpen(true);
  };

  const openEdit = (job: CronRow) => {
    setEditingJob(job);
    setNameInput(job.name);
    setScheduleInput(job.schedule);
    setEnabledInput(job.enabled);
    setCommandInput(job.commandName ?? commands[0]?.name ?? '');
    setArgsInput(job.commandArgs ?? '{}');
    setEditorOpen(true);
  };

  const saveCron = async () => {
    setSaving(true);
    try {
      const isCode = editingJob?.source === 'code';
      await apiFetch('/api/crons', token, {
        method: 'POST',
        body: JSON.stringify({
          name: nameInput.trim(),
          schedule: scheduleInput.trim(),
          enabled: enabledInput,
          ...(isCode
            ? {}
            : {
                commandName: commandInput.trim(),
                commandArgs: argsInput.trim() || '{}',
              }),
        }),
      });
      setEditorOpen(false);
      onError('');
      onToast?.(editingJob ? `Updated cron "${nameInput.trim()}"` : `Created cron "${nameInput.trim()}"`);
      await load();
    } catch (e: any) {
      onError(e?.message || 'Failed to save cron');
    } finally {
      setSaving(false);
    }
  };

  const deleteCron = async (name: string) => {
    try {
      await apiFetch(`/api/crons?name=${encodeURIComponent(name)}`, token, {
        method: 'DELETE',
      });
      onToast?.(`Deleted cron "${name}"`);
      await load();
    } catch (e: any) {
      onError(e?.message || 'Failed to delete cron');
    }
  };

  const runNow = async (name: string) => {
    try {
      await apiFetch('/api/crons/run', token, {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      onError('');
      await load();
    } catch (e: any) {
      onError(e?.message || 'Failed to run job');
    }
  };

  const isCodeEdit = editingJob?.source === 'code';

  return (
    <PageCard
      title={`Scheduled Jobs (${filtered.length})`}
      subtitle="Create command-backed crons or edit schedules"
      icon={<Clock size={16} />}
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
              placeholder="Filter jobs..."
            />
          </div>
          <button className="btn btn-primary btn-sm" onClick={openCreate}>
            <Plus size={14} /> Create Cron
          </button>
        </>
      }
    >
      <DataTable
        rows={filtered}
        rowKey={(r) => r.name}
        defaultPageSize={10}
        emptyTitle="No scheduled jobs registered"
        emptyDescription="Click Create Cron to schedule a command or export handlers in src/crons.ts."
        columns={[
          {
            key: 'name',
            header: 'Name',
            render: (r) => (
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-[#e6edf7]">{r.name}</span>
                <span className="inline-flex rounded-full border border-[#1f2b40] bg-[#0c121e] px-2 py-0.5 text-[10px] text-[#8a9bb5]">
                  {r.source === 'custom' ? r.commandName || 'custom' : 'code'}
                </span>
              </div>
            ),
          },
          {
            key: 'schedule',
            header: 'Schedule',
            render: (r) => <span className="font-mono text-xs text-[#8a9bb5]">{r.schedule}</span>,
          },
          {
            key: 'status',
            header: 'Status',
            render: (r) => {
              const cls = !r.enabled
                ? 'border-[#1f2b40] bg-[#0c121e] text-[#8a9bb5]'
                : r.lastStatus === 'error'
                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300';
              return (
                <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${cls}`}>
                  {!r.enabled ? 'disabled' : (r.lastStatus ?? 'scheduled')}
                </span>
              );
            },
          },
          {
            key: 'lastRun',
            header: 'Last Run',
            render: (r) => (
              <span className="font-mono text-xs text-[#8a9bb5]">
                {r.lastRunAt ? new Date(r.lastRunAt).toLocaleString() : 'Never'}
              </span>
            ),
          },
          {
            key: 'nextRun',
            header: 'Next Run',
            render: (r) => (
              <span className="font-mono text-xs text-[#8a9bb5]">
                {r.nextRunAt ? new Date(r.nextRunAt).toLocaleString() : '—'}
              </span>
            ),
          },
          {
            key: 'actions',
            header: '',
            align: 'right',
            render: (r) => (
              <ActionMenu
                items={[
                  {
                    label: 'Details',
                    icon: <Eye size={13} />,
                    onClick: () => setInspectJob(r),
                  },
                  {
                    label: 'Edit',
                    icon: <Pencil size={13} />,
                    onClick: () => openEdit(r),
                  },
                  {
                    label: 'Run now',
                    icon: <Play size={13} />,
                    onClick: () => void runNow(r.name),
                  },
                  ...(r.source === 'custom'
                    ? [
                        {
                          label: 'Delete',
                          icon: <Trash2 size={13} />,
                          danger: true,
                          onClick: () => setConfirmDelete(r.name),
                        },
                      ]
                    : []),
                ]}
              />
            ),
          },
        ]}
      />

      <SlideOver
        open={editorOpen}
        title={editingJob ? `Edit Cron: ${editingJob.name}` : 'Create Cron Job'}
        subtitle={
          isCodeEdit
            ? 'Adjust schedule or toggle enabled state for this code-defined job'
            : 'Schedule a registered domain command using a cron expression or interval'
        }
        onClose={() => setEditorOpen(false)}
        footer={
          <>
            <button className="btn" onClick={() => setEditorOpen(false)}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              disabled={
                saving ||
                !nameInput.trim() ||
                !scheduleInput.trim() ||
                (!isCodeEdit && !commandInput.trim())
              }
              onClick={saveCron}
            >
              {saving ? 'Saving...' : editingJob ? 'Save Changes' : 'Create Cron'}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <label className="grid gap-1.5">
            <span className="text-[#8a9bb5]">Job Name</span>
            <input
              className="input font-mono"
              autoFocus={!editingJob}
              disabled={Boolean(editingJob)}
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="e.g. nightly-cleanup"
            />
          </label>

          <div className="grid gap-1.5">
            <span className="text-[#8a9bb5]">Schedule (5-field cron or e.g. every 60s)</span>
            <input
              className="input font-mono"
              value={scheduleInput}
              onChange={(e) => setScheduleInput(e.target.value)}
              placeholder="*/5 * * * *"
            />
            <div className="flex flex-wrap gap-1.5 pt-1">
              {SCHEDULE_PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setScheduleInput(p.value)}
                  className="rounded-full border border-[#1f2b40] bg-[#0c121e] px-2.5 py-0.5 text-[11px] text-[#8a9bb5] hover:border-[#38bdf8]/40 hover:text-[#e6edf7]"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {!isCodeEdit && (
            <>
              <label className="grid gap-1.5">
                <span className="text-[#8a9bb5]">Domain Command</span>
                <select
                  className="select"
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                >
                  {commands.length === 0 ? (
                    <option value="">No commands registered</option>
                  ) : (
                    commands.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name} ({c.isolation})
                      </option>
                    ))
                  )}
                </select>
              </label>

              <label className="grid gap-1.5">
                <span className="text-[#8a9bb5]">Command Arguments (JSON)</span>
                <textarea
                  className="textarea"
                  rows={4}
                  value={argsInput}
                  onChange={(e) => setArgsInput(e.target.value)}
                />
              </label>
            </>
          )}

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#1f2b40] bg-[#0c121e]/70 px-3.5 py-2.5">
            <div>
              <div className="font-medium text-[#e6edf7]">Enabled</div>
              <div className="mt-0.5 text-[#8a9bb5]">Run automatically when due</div>
            </div>
            <input
              type="checkbox"
              checked={enabledInput}
              onChange={(e) => setEnabledInput(e.target.checked)}
            />
          </label>
        </div>
      </SlideOver>

      <SlideOver
        open={inspectJob !== null}
        title={inspectJob ? `Cron: ${inspectJob.name}` : 'Cron Details'}
        subtitle={inspectJob ? `Schedule: ${inspectJob.schedule}` : undefined}
        onClose={() => setInspectJob(null)}
        footer={
          <>
            <button className="btn" onClick={() => setInspectJob(null)}>
              Close
            </button>
            {inspectJob && (
              <button
                className="btn btn-primary"
                onClick={async () => {
                  await runNow(inspectJob.name);
                  setInspectJob(null);
                }}
              >
                <Play size={14} /> Run Now
              </button>
            )}
          </>
        }
      >
        {inspectJob && (
          <div className="space-y-3 text-xs">
            <div className="space-y-1.5 rounded-xl border border-[#1f2b40] bg-[#0c121e]/70 p-3">
              <div><span className="text-[#8a9bb5]">Source:</span> {inspectJob.source}</div>
              {inspectJob.commandName && (
                <div><span className="text-[#8a9bb5]">Command:</span> {inspectJob.commandName}</div>
              )}
              <div><span className="text-[#8a9bb5]">Enabled:</span> {inspectJob.enabled ? 'Yes' : 'No'}</div>
              <div><span className="text-[#8a9bb5]">Last Status:</span> {inspectJob.lastStatus ?? '—'}</div>
              <div><span className="text-[#8a9bb5]">Last Run:</span> {inspectJob.lastRunAt ? new Date(inspectJob.lastRunAt).toLocaleString() : 'Never'}</div>
              <div><span className="text-[#8a9bb5]">Next Run:</span> {inspectJob.nextRunAt ? new Date(inspectJob.nextRunAt).toLocaleString() : '—'}</div>
            </div>
            {inspectJob.commandArgs && (
              <div>
                <div className="mb-1 text-xs font-semibold text-[#8a9bb5]">Command Arguments</div>
                <pre className="code m-0">{inspectJob.commandArgs}</pre>
              </div>
            )}
            {inspectJob.lastError && (
              <div>
                <div className="mb-1 text-xs font-semibold text-rose-300">Last Error</div>
                <pre className="code border-rose-500/35 text-rose-300">{inspectJob.lastError}</pre>
              </div>
            )}
          </div>
        )}
      </SlideOver>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Delete Cron Job"
        description={`Delete custom cron job "${confirmDelete}"?`}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={async () => {
          if (confirmDelete) await deleteCron(confirmDelete);
          setConfirmDelete(null);
        }}
      />
    </PageCard>
  );
}
