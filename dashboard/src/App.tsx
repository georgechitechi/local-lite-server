import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Clock,
  Database,
  FolderArchive,
  HardDrive,
  History,
  KeyRound,
  Layers,
  MailCheck,
  Menu,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Settings as SettingsIcon,
  Sliders,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import {
  apiFetch,
  getActiveProject,
  getStoredToken,
  setActiveProject,
  setStoredToken,
  type StatsPayload,
} from './api';
import { AuthKeys } from './pages/AuthKeys';
import { Backups } from './pages/Backups';
import { SlideOver } from './components/SlideOver';
import { ChangeLog } from './pages/ChangeLog';
import { Commands } from './pages/Commands';
import { Crons } from './pages/Crons';
import { DataBrowser } from './pages/DataBrowser';
import { EnvVars } from './pages/EnvVars';
import { Lenses } from './pages/Lenses';
import { LoginGate } from './pages/LoginGate';
import { Outbox } from './pages/Outbox';
import { Overview } from './pages/Overview';
import { Settings } from './pages/Settings';
import { Storage } from './pages/Storage';

type PageId =
  | 'overview'
  | 'data'
  | 'lenses'
  | 'commands'
  | 'outbox'
  | 'crons'
  | 'changelog'
  | 'auth'
  | 'storage'
  | 'backups'
  | 'env'
  | 'settings';

const NAV: Array<{ id: PageId; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'data', label: 'Data Browser', icon: Database },
  { id: 'lenses', label: 'Sync Lenses & WS', icon: Layers },
  { id: 'commands', label: 'Commands', icon: Terminal },
  { id: 'outbox', label: 'Outbox Queue', icon: MailCheck },
  { id: 'crons', label: 'Scheduled Jobs', icon: Clock },
  { id: 'changelog', label: 'Change Log', icon: History },
  { id: 'auth', label: 'Auth & API Keys', icon: KeyRound },
  { id: 'storage', label: 'Storage', icon: FolderArchive },
  { id: 'backups', label: 'Backups', icon: HardDrive },
  { id: 'env', label: 'Env Vars', icon: Sliders },
];

function readHashPage(): PageId {
  const h = window.location.hash.replace(/^#/, '') as PageId;
  if (h === 'settings') return 'settings';
  return NAV.some((n) => n.id === h) ? h : 'overview';
}

export function App() {
  const [page, setPage] = useState<PageId>(readHashPage);
  const [token, setToken] = useState<string>(getStoredToken);
  const [authenticated, setAuthenticated] = useState<boolean>(() => Boolean(getStoredToken()));
  const [stats, setStats] = useState<StatsPayload | null>(null);
  const [error, setError] = useState<string>('');
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [projects, setProjects] = useState<Array<{ slug: string; dialect: string }>>([]);
  const [project, setProject] = useState<string>(getActiveProject);
  const [showCreateProject, setShowCreateProject] = useState<boolean>(false);
  const [newProjectSlug, setNewProjectSlug] = useState<string>('');
  const [toast, setToast] = useState<string>('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3000);
  }, []);

  const loadProjects = useCallback(async () => {
    try {
      const res = await apiFetch<{ projects: Array<{ slug: string; dialect: string }> }>(
        '/api/projects',
        token,
      );
      if (Array.isArray(res.projects)) {
        setProjects(res.projects);
        if (!getActiveProject() && res.projects.length > 0) {
          setActiveProject(res.projects[0].slug);
          setProject(res.projects[0].slug);
        }
      }
    } catch {
      // Single-project mode returns 404 for /api/projects
    }
  }, [token]);

  useEffect(() => {
    if (!authenticated) return;
    void loadProjects();
  }, [loadProjects, authenticated]);

  const loadStats = useCallback(
    async (force = false) => {
      try {
        const next = await apiFetch<StatsPayload>(
          force ? '/stats.json?force=1' : '/stats.json',
          token,
        );
        setStats(next);
        setError('');
        setLastUpdated(new Date().toLocaleTimeString());
      } catch (e: any) {
        setStats(null);
        setError(
          `${e?.message || 'Unauthorized'} — please sign in again.`,
        );
      }
    },
    [token],
  );

  useEffect(() => {
    if (!authenticated) return;
    void loadStats();
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadStats();
      }
    }, 15_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadStats();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadStats, autoRefresh, authenticated]);

  useEffect(() => {
    const onHash = () => setPage(readHashPage());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = (next: PageId) => {
    window.location.hash = `#${next}`;
    setPage(next);
    setMobileNavOpen(false);
  };

  const activeTitle =
    page === 'settings'
      ? 'Settings'
      : (NAV.find((n) => n.id === page)?.label ?? 'Dashboard');

  if (!authenticated || (!stats && error)) {
    return (
      <LoginGate
        externalError={error}
        onAuthenticated={({ token: nextToken }) => {
          if (nextToken !== undefined) {
            setToken(nextToken);
          }
          setAuthenticated(true);
          setError('');
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-left">
          <button
            className="btn btn-sm mobile-menu-btn"
            onClick={() => setMobileNavOpen((v) => !v)}
            aria-label="Toggle navigation"
          >
            {mobileNavOpen ? <X size={16} /> : <Menu size={16} />}
          </button>
          <div className="brand-mark">
            <Zap size={16} />
          </div>
          <span className="brand-name">local-lite-server</span>
          <span className={`header-badge ${stats ? 'ok' : 'err'}`}>
            <span className={`status-dot ${stats ? '' : 'err'}`} />
            {stats ? stats.server.dialect : 'Disconnected'}
          </span>
        </div>

        <div className="header-right">
          {projects.length > 0 && (
            <div className="row" style={{ gap: 6 }}>
              <select
                className="select"
                style={{ padding: '4px 8px', fontSize: 12 }}
                value={project}
                onChange={(e) => {
                  const next = e.target.value;
                  setActiveProject(next);
                  setProject(next);
                  void loadStats(true);
                }}
              >
                {projects.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    /p/{p.slug} ({p.dialect})
                  </option>
                ))}
              </select>
              <button
                className="btn btn-sm"
                title="Create new project"
                onClick={() => {
                  setNewProjectSlug('');
                  setShowCreateProject(true);
                }}
              >
                <Plus size={13} />
              </button>
            </div>
          )}
          <button
            className={`btn btn-sm ${autoRefresh ? 'btn-active' : ''}`}
            onClick={() => setAutoRefresh((v) => !v)}
            title="Toggle 15s auto-refresh"
          >
            {autoRefresh ? <Pause size={13} /> : <Play size={13} />}
            <span className="hide-xs">{autoRefresh ? 'Live' : 'Paused'}</span>
          </button>
          <button
            className="btn btn-sm"
            onClick={() => void loadStats(true)}
            title={lastUpdated ? `Last updated ${lastUpdated}` : 'Refresh now'}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </header>

      <div className="layout">
        {mobileNavOpen && (
          <div
            className="sidebar-backdrop"
            onClick={() => setMobileNavOpen(false)}
          />
        )}
        <aside className={`sidebar ${mobileNavOpen ? 'open' : ''}`}>
          <div className="sidebar-label">Engine</div>
          <div className="sidebar-nav">
            {NAV.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                className={`nav-item ${page === id ? 'active' : ''}`}
                onClick={() => navigate(id)}
              >
                <Icon size={16} />
                {label}
              </button>
            ))}
          </div>

          <div className="sidebar-footer">
            <button
              className={`nav-item ${page === 'settings' ? 'active' : ''}`}
              onClick={() => navigate('settings')}
            >
              <SettingsIcon size={16} />
              Settings
            </button>
          </div>
        </aside>

        <main className="main">
          <h1 className="page-heading">{activeTitle}</h1>
          {error && page !== 'settings' && (
            <div className="banner-err row" style={{ justifyContent: 'space-between' }}>
              <span>{error}</span>
              <button
                className="btn btn-sm"
                onClick={() => navigate('settings')}
              >
                <SettingsIcon size={13} /> Open Settings
              </button>
            </div>
          )}

          {page === 'settings' && (
            <Settings
              token={token}
              onSaveToken={setToken}
              autoRefresh={autoRefresh}
              onToggleAutoRefresh={setAutoRefresh}
              stats={stats}
              onLogout={async () => {
                await fetch('/admin/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
                setStoredToken('');
                setToken('');
                setAuthenticated(false);
                setStats(null);
                setError('');
              }}
            />
          )}

          {stats && page !== 'settings' && (
            <>
              {page === 'overview' && <Overview stats={stats} token={token} />}
              {page === 'data' && (
                <DataBrowser stats={stats} token={token} onError={setError} />
              )}
              {page === 'lenses' && <Lenses stats={stats} token={token} />}
              {page === 'commands' && <Commands stats={stats} token={token} />}
              {page === 'outbox' && (
                <Outbox token={token} onError={setError} />
              )}
              {page === 'crons' && (
                <Crons token={token} onError={setError} />
              )}
              {page === 'changelog' && (
                <ChangeLog
                  stats={stats}
                  token={token}
                  onError={setError}
                  onRefreshStats={loadStats}
                />
              )}
              {page === 'auth' && (
                <AuthKeys token={token} onError={setError} />
              )}
              {page === 'storage' && (
                <Storage token={token} onError={setError} onToast={showToast} />
              )}
              {page === 'backups' && (
                <Backups token={token} onError={setError} onToast={showToast} />
              )}
              {page === 'env' && (
                <EnvVars token={token} onError={setError} onToast={showToast} />
              )}
            </>
          )}
        </main>
      </div>

      {toast && (
        <div
          style={{
            position: 'fixed',
            right: 20,
            bottom: 20,
            zIndex: 80,
            padding: '10px 14px',
            borderRadius: 10,
            background: 'var(--card)',
            border: '1px solid rgba(52, 211, 153, 0.45)',
            color: 'var(--ok)',
            fontSize: 13,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
          }}
        >
          {toast}
        </div>
      )}

      <SlideOver
        open={showCreateProject}
        title="Create New Project"
        subtitle="Mount an isolated project under /p/:slug"
        onClose={() => setShowCreateProject(false)}
        footer={
          <>
            <button className="btn" onClick={() => setShowCreateProject(false)}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              disabled={!newProjectSlug.trim()}
              onClick={async () => {
                const slug = newProjectSlug.trim().toLowerCase();
                if (!slug) return;
                try {
                  const res = await apiFetch<{ project: { slug: string } }>('/api/projects', token, {
                    method: 'POST',
                    body: JSON.stringify({ slug }),
                  });
                  setActiveProject(res.project.slug);
                  setProject(res.project.slug);
                  setShowCreateProject(false);
                  await loadProjects();
                  await loadStats(true);
                } catch (e: any) {
                  setError(e?.message || 'Failed to create project');
                }
              }}
            >
              <Plus size={14} /> Create Project
            </button>
          </>
        }
      >
        <label style={{ display: 'grid', gap: 6, fontSize: 13 }}>
          <span className="kpi-sub">Project Slug (lowercase a-z, 0-9, -)</span>
          <input
            className="input"
            autoFocus
            value={newProjectSlug}
            onChange={(e) => setNewProjectSlug(e.target.value)}
            placeholder="e.g. my-app"
          />
        </label>
      </SlideOver>
    </div>
  );
}
