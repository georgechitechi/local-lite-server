import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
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
  Search,
  Settings as SettingsIcon,
  Sliders,
  Terminal,
  User,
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
import { CommandPalette, type PaletteItem } from './components/CommandPalette';
import { SlideOver } from './components/SlideOver';
import { LoginGate } from './pages/LoginGate';
import { Overview } from './pages/Overview';

const AuthKeys = lazy(() => import('./pages/AuthKeys').then((m) => ({ default: m.AuthKeys })));
const Backups = lazy(() => import('./pages/Backups').then((m) => ({ default: m.Backups })));
const ChangeLog = lazy(() => import('./pages/ChangeLog').then((m) => ({ default: m.ChangeLog })));
const Commands = lazy(() => import('./pages/Commands').then((m) => ({ default: m.Commands })));
const Crons = lazy(() => import('./pages/Crons').then((m) => ({ default: m.Crons })));
const DataBrowser = lazy(() => import('./pages/DataBrowser').then((m) => ({ default: m.DataBrowser })));
const EnvVars = lazy(() => import('./pages/EnvVars').then((m) => ({ default: m.EnvVars })));
const Lenses = lazy(() => import('./pages/Lenses').then((m) => ({ default: m.Lenses })));
const Outbox = lazy(() => import('./pages/Outbox').then((m) => ({ default: m.Outbox })));
const Profile = lazy(() => import('./pages/Profile').then((m) => ({ default: m.Profile })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const Storage = lazy(() => import('./pages/Storage').then((m) => ({ default: m.Storage })));

type PageId =
  | 'overview'
  | 'data'
  | 'lenses'
  | 'commands'
  | 'outbox'
  | 'crons'
  | 'changelog'
  | 'keys'
  | 'storage'
  | 'backups'
  | 'env'
  | 'profile'
  | 'settings';

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{ id: PageId; label: string; icon: typeof Activity }>;
}> = [
  {
    label: 'Sync Engine',
    items: [
      { id: 'overview', label: 'Overview', icon: Activity },
      { id: 'data', label: 'Data Browser', icon: Database },
      { id: 'lenses', label: 'Sync Lenses & WS', icon: Layers },
      { id: 'changelog', label: 'Change Log', icon: History },
    ],
  },
  {
    label: 'Automation',
    items: [
      { id: 'commands', label: 'Commands', icon: Terminal },
      { id: 'outbox', label: 'Outbox Queue', icon: MailCheck },
      { id: 'crons', label: 'Scheduled Jobs', icon: Clock },
    ],
  },
  {
    label: 'Platform',
    items: [
      { id: 'keys', label: 'Auth & API Keys', icon: KeyRound },
      { id: 'storage', label: 'Storage', icon: FolderArchive },
      { id: 'backups', label: 'Backups', icon: HardDrive },
      { id: 'env', label: 'Env Vars', icon: Sliders },
    ],
  },
];

const NAV = NAV_GROUPS.flatMap((g) => g.items);

function readPathPage(): PageId {
  const seg = window.location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] as PageId;
  if (seg === 'settings' || seg === 'profile') return seg;
  if (NAV.some((n) => n.id === seg)) return seg;
  const hashSeg = window.location.hash.replace(/^#/, '') as PageId;
  if (hashSeg === 'settings' || hashSeg === 'profile') return hashSeg;
  return NAV.some((n) => n.id === hashSeg) ? hashSeg : 'overview';
}

export function App() {
  const [page, setPage] = useState<PageId>(readPathPage);
  const [token, setToken] = useState<string>(getStoredToken);
  const [authenticated, setAuthenticated] = useState<boolean>(() => Boolean(getStoredToken()));
  const [stats, setStats] = useState<StatsPayload | null>(null);
  const [error, setError] = useState<string>('');
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [projects, setProjects] = useState<Array<{ slug: string; dialect: string }>>([]);
  const [project, setProject] = useState<string>(getActiveProject);
  const [showCreateProject, setShowCreateProject] = useState<boolean>(false);
  const [newProjectSlug, setNewProjectSlug] = useState<string>('');
  const [toast, setToast] = useState<string>('');
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [selectedTable, setSelectedTable] = useState<string | undefined>(undefined);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
    const onPopState = () => setPage(readPathPage());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = (next: PageId) => {
    const targetPath = next === 'overview' ? '/' : `/${next}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setPage(next);
    setMobileNavOpen(false);
  };

  const paletteItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      ...NAV.map(({ id, label, icon: Icon }) => ({
        id: `page:${id}`,
        label,
        category: 'Page',
        icon: <Icon size={14} />,
        onSelect: () => navigate(id),
      })),
      {
        id: 'page:profile',
        label: 'My Profile',
        category: 'Account',
        icon: <User size={14} />,
        onSelect: () => navigate('profile'),
      },
      {
        id: 'page:settings',
        label: 'Settings',
        category: 'Page',
        icon: <SettingsIcon size={14} />,
        onSelect: () => navigate('settings'),
      },
    ];
    if (stats) {
      for (const t of stats.tables) {
        items.push({
          id: `table:${t.name}`,
          label: t.name,
          category: 'Table',
          icon: <Database size={14} />,
          onSelect: () => {
            setSelectedTable(t.name);
            navigate('data');
          },
        });
      }
      for (const c of stats.commands) {
        items.push({
          id: `cmd:${c.name}`,
          label: c.name,
          category: 'Command',
          icon: <Terminal size={14} />,
          onSelect: () => navigate('commands'),
        });
      }
      for (const l of stats.lenses) {
        items.push({
          id: `lens:${l}`,
          label: l,
          category: 'Lens',
          icon: <Layers size={14} />,
          onSelect: () => navigate('lenses'),
        });
      }
    }
    return items;
  }, [stats]);

  if (!authenticated || (!stats && error)) {
    return (
      <LoginGate
        externalError={error}
        onAuthenticated={({ token: nextToken, email }) => {
          if (nextToken !== undefined) {
            setToken(nextToken);
          }
          if (email !== undefined) setAdminEmail(email);
          setAuthenticated(true);
          setError('');
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 flex h-[58px] items-center justify-between gap-3.5 border-b border-[#1f2b40] bg-[#0a0f19]/85 px-5 backdrop-blur-md max-sm:px-3">
        <div className="flex min-w-0 items-center gap-2.5 overflow-hidden">
          <button
            className="btn btn-sm hidden max-[860px]:inline-flex"
            onClick={() => setMobileNavOpen((v) => !v)}
            aria-label="Toggle navigation"
          >
            {mobileNavOpen ? <X size={16} /> : <Menu size={16} />}
          </button>
          <div className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-[#0284c7] to-[#38bdf8] text-[#061320]">
            <Zap size={16} />
          </div>
          <span className="truncate font-bold tracking-tight">local-lite-server</span>
        </div>

        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
          <button
            className="btn btn-sm max-sm:hidden"
            onClick={() => setPaletteOpen(true)}
            title="Command Palette (Ctrl+K)"
          >
            <Search size={13} />
            <span className="text-[#8a9bb5]">Jump...</span>
            <kbd className="rounded border border-[#1f2b40] bg-[#0c121e] px-1 text-[10px] text-[#8a9bb5]">
              Ctrl K
            </kbd>
          </button>
          {projects.length > 0 && (
            <div className="flex items-center gap-1.5">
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
            <span className="max-sm:hidden">{autoRefresh ? 'Live' : 'Paused'}</span>
          </button>
          <button
            className={`btn btn-sm ${page === 'profile' ? 'border-[#38bdf8] text-[#38bdf8]' : ''}`}
            onClick={() => navigate('profile')}
            title={adminEmail ? `Profile (${adminEmail})` : 'My Profile'}
            aria-label="Open profile"
          >
            <User size={13} />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {mobileNavOpen && (
          <div
            className="hidden max-[860px]:fixed max-[860px]:inset-0 max-[860px]:top-[58px] max-[860px]:z-30 max-[860px]:block max-[860px]:bg-[#03060c]/65 max-[860px]:backdrop-blur-[2px]"
            onClick={() => setMobileNavOpen(false)}
          />
        )}
        <aside
          className={`sticky top-[58px] flex h-[calc(100vh-58px)] w-[236px] shrink-0 flex-col gap-1 border-r border-[#1f2b40] bg-[#0c121e] px-3 pt-4 pb-3 max-[860px]:fixed max-[860px]:inset-y-0 max-[860px]:top-[58px] max-[860px]:left-0 max-[860px]:z-40 max-[860px]:w-64 max-[860px]:shadow-2xl max-[860px]:transition-transform ${
            mobileNavOpen ? 'max-[860px]:translate-x-0' : 'max-[860px]:-translate-x-full'
          }`}
        >
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto">
            {NAV_GROUPS.map((group) => (
              <div key={group.label}>
                <div className="px-3 pt-1 pb-1.5 text-[10.5px] font-semibold uppercase tracking-widest text-[#8a9bb5]">
                  {group.label}
                </div>
                <div className="flex flex-col gap-0.5">
                  {group.items.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-[13.5px] transition ${
                        page === id
                          ? 'border-[#38bdf8]/35 bg-[#38bdf8]/15 font-semibold text-sky-200'
                          : 'border-transparent bg-transparent text-[#8a9bb5] hover:bg-[#111927] hover:text-[#e6edf7]'
                      }`}
                      onClick={() => navigate(id)}
                    >
                      <Icon size={16} />
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="sticky bottom-0 mt-2 border-t border-[#1f2b40] bg-[#0c121e] pt-2.5">
            <button
              className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-[13.5px] transition ${
                page === 'settings'
                  ? 'border-[#38bdf8]/35 bg-[#38bdf8]/15 font-semibold text-sky-200'
                  : 'border-transparent bg-transparent text-[#8a9bb5] hover:bg-[#111927] hover:text-[#e6edf7]'
              }`}
              onClick={() => navigate('settings')}
            >
              <SettingsIcon size={16} />
              Settings
            </button>
          </div>
        </aside>

        <main className="max-w-[1340px] flex-1 overflow-y-auto px-7 py-6 max-[860px]:w-full max-[860px]:p-4">
          <Suspense
            fallback={
              <div className="rounded-2xl border border-[#1f2b40] bg-[#111927] p-6 text-xs text-[#8a9bb5]">
                Loading module...
              </div>
            }
          >
          {error && page !== 'settings' && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-rose-400/45 bg-red-900/25 px-3.5 py-2.5 text-[13px] text-rose-200">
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
                await fetch('/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
                setStoredToken('');
                setToken('');
                setAuthenticated(false);
                setStats(null);
                setError('');
              }}
            />
          )}

          {page === 'profile' && (
            <Profile
              token={token}
              onError={setError}
              onToast={showToast}
              onLogout={async (allDevices) => {
                await fetch(allDevices ? '/logout?all=1' : '/logout', {
                  method: 'POST',
                  credentials: 'include',
                }).catch(() => {});
                setStoredToken('');
                setToken('');
                setAuthenticated(false);
                setStats(null);
                setError('');
              }}
            />
          )}

          {stats && page !== 'settings' && page !== 'profile' && (
            <>
              {page === 'overview' && (
                <Overview
                  stats={stats}
                  token={token}
                  onToast={showToast}
                  onOpenTable={(tbl) => {
                    setSelectedTable(tbl);
                    navigate('data');
                  }}
                />
              )}
              {page === 'data' && (
                <DataBrowser
                  stats={stats}
                  token={token}
                  onError={setError}
                  initialTable={selectedTable}
                />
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
              {page === 'keys' && (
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
          </Suspense>
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        items={paletteItems}
      />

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
