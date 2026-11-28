import { useState } from 'react';
import { Check, KeyRound, LogOut, Settings as SettingsIcon, Trash2 } from 'lucide-react';
import { setStoredToken, type StatsPayload } from '../api';
import { PageCard } from '../components/PageCard';

export function Settings({
  token,
  onSaveToken,
  autoRefresh,
  onToggleAutoRefresh,
  stats,
  onLogout,
}: {
  token: string;
  onSaveToken: (next: string) => void;
  autoRefresh: boolean;
  onToggleAutoRefresh: (next: boolean) => void;
  stats: StatsPayload | null;
  onLogout?: () => void | Promise<void>;
}) {
  const [draft, setDraft] = useState(token);
  const [saved, setSaved] = useState(false);

  const save = () => {
    const clean = draft.trim();
    setStoredToken(clean);
    onSaveToken(clean);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const clear = () => {
    setDraft('');
    setStoredToken('');
    onSaveToken('');
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <PageCard
        title="Authentication"
        subtitle="Optional SERVER_API_KEY override for this browser tab"
        icon={<KeyRound size={16} />}
        actions={
          <>
            <button className="btn btn-primary btn-sm" onClick={save}>
              <Check size={14} /> {saved ? 'Saved' : 'Save Key'}
            </button>
            <button className="btn btn-danger btn-sm" onClick={clear}>
              <Trash2 size={14} /> Clear
            </button>
          </>
        }
      >
        <input
          className="input"
          type="password"
          style={{ width: '100%' }}
          placeholder="Paste SERVER_API_KEY..."
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
          }}
        />
      </PageCard>

      <PageCard
        title="Dashboard Preferences"
        icon={<SettingsIcon size={16} />}
        actions={
          onLogout ? (
            <button className="btn btn-danger btn-sm" onClick={() => void onLogout()}>
              <LogOut size={14} /> Sign Out
            </button>
          ) : undefined
        }
      >
        <label
          className="row"
          style={{ cursor: 'pointer', marginBottom: 12, fontSize: 13.5 }}
        >
          <input
            type="checkbox"
            checked={autoRefresh}
            onChange={(e) => onToggleAutoRefresh(e.target.checked)}
          />
          Auto-refresh metrics every 15 seconds
        </label>
        {stats && (
          <div className="kpi-sub">
            Connected to <strong>{stats.server.dialect}</strong> · Node{' '}
            <strong>{stats.server.nodeVersion}</strong> · Multi-instance:{' '}
            <strong>{stats.server.multiInstance ? 'enabled' : 'off'}</strong>
          </div>
        )}
      </PageCard>
    </div>
  );
}
