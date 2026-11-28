import { useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  LogOut,
  Server,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { setStoredToken, useDashboardData, type StatsPayload } from '../api';
import { PageCard } from '../components/PageCard';

interface ServerSettingsPayload {
  appName: string;
  dialect: string;
  multiInstance: boolean;
  autoMigrate: boolean;
  dashboardEnabled: boolean;
  allowConsoleSignup: boolean;
  authEnabled: boolean;
  smtpConfigured: boolean;
  smtpFrom: string | null;
  corsOrigins: string[];
  backupDir: string;
  uploadDir: string;
}

function StatusBadge({ on, onText = 'Enabled', offText = 'Off' }: { on: boolean; onText?: string; offText?: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
        on
          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
          : 'border-[#1f2b40] bg-[#0c121e] text-[#8a9bb5]'
      }`}
    >
      {on ? onText : offText}
    </span>
  );
}

export function Settings({
  token,
  onSaveToken,
  autoRefresh,
  onToggleAutoRefresh,
  stats,
  onLogout,
  onToast,
}: {
  token: string;
  onSaveToken: (next: string) => void;
  autoRefresh: boolean;
  onToggleAutoRefresh: (next: boolean) => void;
  stats: StatsPayload | null;
  onLogout?: (allDevices?: boolean) => void | Promise<void>;
  onToast?: (msg: string) => void;
}) {
  const [draft, setDraft] = useState(token);
  const [showKey, setShowKey] = useState(false);
  const [saved, setSaved] = useState(false);
  const [healthResult, setHealthResult] = useState<string>('');

  const [{
    appName,
    dialect,
    multiInstance,
    autoMigrate,
    allowConsoleSignup,
    authEnabled,
    smtpConfigured,
    smtpFrom,
    corsOrigins,
    backupDir,
    uploadDir,
  }] = useDashboardData<ServerSettingsPayload>(
    '/api/settings',
    token,
    {
      appName: 'local-lite-server',
      dialect: stats?.server.dialect ?? 'sqlite',
      multiInstance: stats?.server.multiInstance ?? false,
      autoMigrate: true,
      dashboardEnabled: true,
      allowConsoleSignup: false,
      authEnabled: false,
      smtpConfigured: false,
      smtpFrom: null,
      corsOrigins: ['*'],
      backupDir: './backups',
      uploadDir: './uploads',
    },
    'Failed to load server settings',
    () => {},
  );

  const testHealth = async () => {
    const t0 = performance.now();
    try {
      const res = await fetch('/health');
      const ms = Math.round(performance.now() - t0);
      setHealthResult(`${res.status} OK · ${ms} ms`);
      onToast?.(`Health check passed (${ms} ms)`);
    } catch {
      setHealthResult('Unreachable');
    }
  };

  const origin = window.location.origin;
  const wsOrigin = origin.replace(/^http/, 'ws');
  const endpoints = [
    { label: 'REST / Sync Base URL', value: `${origin}/sync` },
    { label: 'WebSocket Stream', value: `${wsOrigin}/ws` },
    { label: 'SSE Events', value: `${origin}/sync/events` },
    { label: 'Auth Endpoint', value: `${origin}/auth/local/login` },
  ];

  const save = () => {
    const clean = draft.trim();
    setStoredToken(clean);
    onSaveToken(clean);
    setSaved(true);
    onToast?.('API key override updated');
    setTimeout(() => setSaved(false), 2000);
  };

  const clear = () => {
    setDraft('');
    setStoredToken('');
    onSaveToken('');
    onToast?.('Cleared API key override');
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PageCard
          title="Runtime Configuration"
          subtitle="Active environment & server capabilities"
          icon={<Server size={16} />}
          actions={
            <button
              className="btn btn-sm"
              onClick={() => {
                void navigator.clipboard?.writeText(window.location.origin);
                onToast?.(`Copied ${window.location.origin}`);
              }}
            >
              <Copy size={13} /> Copy Base URL
            </button>
          }
        >
          <div className="divide-y divide-[#1f2b40]/70 text-xs">
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#8a9bb5]">Application Name</span>
              <span className="font-mono font-medium text-[#e6edf7]">{appName}</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#8a9bb5]">SQL Dialect</span>
              <span className="font-mono font-medium text-[#38bdf8]">{dialect}</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#8a9bb5]">Multi-Instance Cluster</span>
              <StatusBadge on={multiInstance} onText="Clustered" offText="Single-node" />
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#8a9bb5]">Auto Migrations</span>
              <StatusBadge on={autoMigrate} />
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#8a9bb5]">User JWT Auth (APP_SECRET)</span>
              <StatusBadge on={authEnabled} onText="Configured" offText="Disabled" />
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#8a9bb5]">Console Self-Signup</span>
              <StatusBadge on={allowConsoleSignup} />
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#8a9bb5]">SMTP Mailer</span>
              <div className="flex items-center gap-2">
                {smtpFrom && <span className="font-mono text-[#8a9bb5]">{smtpFrom}</span>}
                <StatusBadge on={smtpConfigured} onText="Configured" offText="Not Set" />
              </div>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#8a9bb5]">CORS Origins</span>
              <span className="font-mono text-[#e6edf7]">{corsOrigins.join(', ') || '*'}</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#8a9bb5]">Backup Directory</span>
              <span className="font-mono text-[#8a9bb5]">{backupDir}</span>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <span className="text-[#8a9bb5]">Upload Directory</span>
              <span className="font-mono text-[#8a9bb5]">{uploadDir}</span>
            </div>
          </div>
        </PageCard>

        <div className="space-y-4">
          <PageCard
            title="Console Preferences & Session"
            subtitle="Browser refresh behavior and active session"
            icon={<SettingsIcon size={16} />}
            actions={
              onLogout ? (
                <div className="flex items-center gap-2">
                  <button className="btn btn-sm" onClick={() => void onLogout(true)}>
                    <LogOut size={13} /> Sign Out All
                  </button>
                  <button className="btn btn-danger btn-sm" onClick={() => void onLogout(false)}>
                    <LogOut size={13} /> Sign Out
                  </button>
                </div>
              ) : undefined
            }
          >
            <div className="space-y-3">
              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#1f2b40] bg-[#0c121e]/70 px-3.5 py-2.5 text-xs">
                <div>
                  <div className="font-medium text-[#e6edf7]">Auto-refresh telemetry</div>
                  <div className="mt-0.5 text-[#8a9bb5]">
                    Poll /stats.json every 15 seconds while tab is visible
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => onToggleAutoRefresh(e.target.checked)}
                />
              </label>

              {stats && (
                <div className="flex items-center gap-2 rounded-xl border border-[#1f2b40] bg-[#0c121e]/70 px-3.5 py-2.5 text-xs text-[#8a9bb5]">
                  <ShieldCheck size={15} className="text-emerald-300" />
                  <span>
                    Connected to <strong className="text-[#e6edf7]">{stats.server.dialect}</strong> · Node{' '}
                    <strong className="text-[#e6edf7]">{stats.server.nodeVersion}</strong>
                  </span>
                </div>
              )}
            </div>
          </PageCard>

          <PageCard
            title="API Key Override"
            subtitle="Optional tab-scoped bearer key in sessionStorage"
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
            <div className="relative flex items-center">
              <input
                className="input w-full pr-9"
                type={showKey ? 'text' : 'password'}
                placeholder="Paste SERVER_API_KEY (optional)..."
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') save();
                }}
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide key' : 'Show key'}
                className="absolute right-2.5 text-[#8a9bb5] hover:text-[#e6edf7]"
              >
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </PageCard>
        </div>
      </div>

      <PageCard
        title="Client Endpoints & Health"
        subtitle="Copy-ready URLs for mobile and web SDK clients"
        icon={<Globe size={16} />}
        actions={
          <div className="flex items-center gap-2">
            {healthResult && (
              <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
                {healthResult}
              </span>
            )}
            <button className="btn btn-sm" onClick={() => void testHealth()}>
              <Activity size={13} /> Ping /health
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {endpoints.map((ep) => (
            <div
              key={ep.label}
              className="flex items-center justify-between gap-2 rounded-xl border border-[#1f2b40] bg-[#0c121e]/70 px-3.5 py-2.5 text-xs"
            >
              <div className="min-w-0">
                <div className="text-[#8a9bb5]">{ep.label}</div>
                <div className="truncate font-mono text-[#e6edf7]">{ep.value}</div>
              </div>
              <button
                className="btn btn-sm shrink-0"
                onClick={() => {
                  void navigator.clipboard?.writeText(ep.value);
                  onToast?.(`Copied ${ep.label}`);
                }}
              >
                <Copy size={12} /> Copy
              </button>
            </div>
          ))}
        </div>
      </PageCard>
    </div>
  );
}
