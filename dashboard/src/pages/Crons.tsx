import { Play } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';

interface CronRow {
  name: string;
  schedule: string;
  enabled: boolean;
  nextRunAt: number;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastError: string | null;
}

export function Crons({
  token,
  onError,
}: {
  token: string;
  onError: (msg: string) => void;
}) {
  const [{ rows }, load] = useDashboardData<{ rows: CronRow[] }>(
    '/api/crons',
    token,
    { rows: [] },
    'Failed to load scheduled jobs',
    onError,
  );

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

  return (
    <div className="stack">
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div
          className="row"
          style={{ padding: '14px 18px', justifyContent: 'space-between' }}
        >
          <span className="card-title" style={{ margin: 0 }}>
            Scheduled Jobs ({rows.length})
          </span>
          <span className="kpi-sub">Define jobs in src/crons.ts</span>
        </div>
        {rows.length === 0 ? (
          <div className="empty">No scheduled jobs registered</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Schedule</th>
                  <th>Status</th>
                  <th>Last Run</th>
                  <th>Next Run</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.name}>
                    <td className="mono">{r.name}</td>
                    <td className="mono">{r.schedule}</td>
                    <td>
                      <span
                        className={`pill ${
                          r.lastStatus === 'error'
                            ? 'pill-err'
                            : r.enabled
                              ? 'pill-ok'
                              : 'pill-muted'
                        }`}
                      >
                        {r.lastStatus ?? (r.enabled ? 'scheduled' : 'disabled')}
                      </span>
                      {r.lastError && (
                        <div className="kpi-sub" style={{ color: '#f87171' }}>
                          {r.lastError}
                        </div>
                      )}
                    </td>
                    <td className="mono">
                      {r.lastRunAt ? new Date(r.lastRunAt).toLocaleString() : '—'}
                    </td>
                    <td className="mono">
                      {r.nextRunAt ? new Date(r.nextRunAt).toLocaleString() : '—'}
                    </td>
                    <td>
                      <button
                        className="btn btn-sm"
                        onClick={() => void runNow(r.name)}
                      >
                        <Play size={12} /> Run now
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
