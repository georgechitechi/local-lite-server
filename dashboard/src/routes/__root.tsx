import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Link,
  Outlet,
  createRootRoute,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router';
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
} from '../api';
import { CommandPalette, type PaletteItem } from '../components/CommandPalette';
import { ErrorPage, NotFoundPage } from '../components/ErrorPage';
import { SlideOver } from '../components/SlideOver';
import {
  type DashboardConfig,
  dashboardConfig as defaultDashboardConfig,
  mergeDashboardConfig,
} from '../config';
import { DashboardContext } from '../context/DashboardContext';
import { LoginGate } from '../pages/LoginGate';

const NAV_GROUPS = [
  {
    label: 'Sync Engine',
    items: [
      { to: '/', label: 'Overview', icon: Activity },
      { to: '/data', label: 'Data Browser', icon: Database },
      { to: '/lenses', label: 'Sync Lenses & WS', icon: Layers },
      { to: '/changelog', label: 'Change Log', icon: History },
    ],
  },
  {
    label: 'Automation',
    items: [
      { to: '/commands', label: 'Commands', icon: Terminal },
      { to: '/outbox', label: 'Outbox Queue', icon: MailCheck },
      { to: '/crons', label: 'Scheduled Jobs', icon: Clock },
    ],
  },
  {
    label: 'Platform',
    items: [
      { to: '/keys', label: 'Auth & API Keys', icon: KeyRound },
      { to: '/storage', label: 'Storage', icon: FolderArchive },
      { to: '/backups', label: 'Backups', icon: HardDrive },
      { to: '/env', label: 'Env Vars', icon: Sliders },
    ],
  },
] as const;

export const Route = createRootRoute({
  component: RootLayout,
  errorComponent: ({ error, reset }) => <ErrorPage error={error} onReset={reset} />,
  notFoundComponent: NotFoundPage,
});

function RootLayout() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const [token, setToken] = useState<string>(getStoredToken);
  const [authenticated, setAuthenticated] = useState<boolean>(() => Boolean(getStoredToken()));
  const [stats, setStats] = useState<StatsPayload | null>(null);
  const [error, setError] = useState<string>('');
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [showDeleted, setShowDeletedState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('lls_show_deleted') === '1';
    } catch {
      return false;
    }
  });
  const setShowDeleted = (next: boolean) => {
    setShowDeletedState(next);
    try {
      localStorage.setItem('lls_show_deleted', next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [projects, setProjects] = useState<Array<{ slug: string; dialect: string }>>([]);
  const [project, setProject] = useState<string>(getActiveProject);
  const [showCreateProject, setShowCreateProject] = useState<boolean>(false);
  const [newProjectSlug, setNewProjectSlug] = useState<string>('');
  const [toast, setToast] = useState<string>('');
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [selectedTable, setSelectedTable] = useState<string | undefined>(undefined);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [config, setConfig] = useState<DashboardConfig>(defaultDashboardConfig);

  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    apiFetch<Partial<DashboardConfig>>('/api/dashboard-config', token)
      .then((overrides) => {
        if (!cancelled) setConfig(mergeDashboardConfig(overrides));
      })
      .catch(() => {
        // Use built-in defaults if local config cannot be fetched
      });
    return () => {
      cancelled = true;
    };
  }, [authenticated, token]);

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
      // Single-project mode returns empty list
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
        setError(`${e?.message || 'Unauthorized'} — please sign in again.`);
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

  const onLogout = useCallback(async (allDevices = false) => {
    await fetch(allDevices ? '/logout?all=1' : '/logout', {
      method: 'POST',
      credentials: 'include',
    }).catch(() => {});
    setStoredToken('');
    setToken('');
    setAuthenticated(false);
    setStats(null);
    setError('');
  }, []);

  const paletteItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      ...NAV_GROUPS.flatMap((g) =>
        g.items.map(({ to, label, icon: Icon }) => ({
          id: `page:${to}`,
          label,
          category: 'Page',
          icon: <Icon size={14} />,
          onSelect: () => void navigate({ to }),
        })),
      ),
      {
        id: 'page:/profile',
        label: 'My Profile',
        category: 'Account',
        icon: <User size={14} />,
        onSelect: () => void navigate({ to: '/profile' }),
      },
      {
        id: 'page:/settings',
        label: 'Settings',
        category: 'Page',
        icon: <SettingsIcon size={14} />,
        onSelect: () => void navigate({ to: '/settings' }),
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
            void navigate({ to: '/data' });
          },
        });
      }
      for (const c of stats.commands) {
        items.push({
          id: `cmd:${c.name}`,
          label: c.name,
          category: 'Command',
          icon: <Terminal size={14} />,
          onSelect: () => void navigate({ to: '/commands' }),
        });
      }
      for (const l of stats.lenses) {
        items.push({
          id: `lens:${l}`,
          label: l,
          category: 'Lens',
          icon: <Layers size={14} />,
          onSelect: () => void navigate({ to: '/lenses' }),
        });
      }
    }
    return items;
  }, [stats, navigate]);

  if (!authenticated || (!stats && error)) {
    return (
      <LoginGate
        externalError={error}
        onAuthenticated={({ token: nextToken, email }) => {
          if (nextToken !== undefined) setToken(nextToken);
          if (email !== undefined) setAdminEmail(email);
          setAuthenticated(true);
          setError('');
        }}
      />
    );
  }

  return (
    <DashboardContext.Provider
      value={{
        config,
        token,
        setToken,
        stats,
        error,
        setError,
        autoRefresh,
        setAutoRefresh,
        showDeleted,
        setShowDeleted,
        showToast,
        loadStats,
        onLogout,
        selectedTable,
        setSelectedTable,
      }}
    >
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
            <Link to="/" className="flex items-center gap-2.5 text-[#e6edf7] no-underline">
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-[#0284c7] to-[#38bdf8] text-[#061320]">
                <Zap size={16} />
              </div>
              <span className="truncate font-bold tracking-tight">Local Lite Server</span>
            </Link>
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
              className={`btn btn-sm ${pathname === '/profile' ? 'border-[#38bdf8] text-[#38bdf8]' : ''}`}
              onClick={() => void navigate({ to: '/profile' })}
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
                    {group.items.map(({ to, label, icon: Icon }) => {
                      const active = pathname === to;
                      return (
                        <Link
                          key={to}
                          to={to}
                          onClick={() => setMobileNavOpen(false)}
                          className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-[13.5px] no-underline transition ${
                            active
                              ? 'border-[#38bdf8]/35 bg-[#38bdf8]/15 font-semibold text-sky-200'
                              : 'border-transparent bg-transparent text-[#8a9bb5] hover:bg-[#111927] hover:text-[#e6edf7]'
                          }`}
                        >
                          <Icon size={16} />
                          {label}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="sticky bottom-0 mt-2 border-t border-[#1f2b40] bg-[#0c121e] pt-2.5">
              <Link
                to="/settings"
                onClick={() => setMobileNavOpen(false)}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-[13.5px] no-underline transition ${
                  pathname === '/settings'
                    ? 'border-[#38bdf8]/35 bg-[#38bdf8]/15 font-semibold text-sky-200'
                    : 'border-transparent bg-transparent text-[#8a9bb5] hover:bg-[#111927] hover:text-[#e6edf7]'
                }`}
              >
                <SettingsIcon size={16} />
                Settings
              </Link>
            </div>
          </aside>

          <main className="max-w-[1340px] flex-1 overflow-y-auto px-7 py-6 max-[860px]:w-full max-[860px]:p-4">
            {error && pathname !== '/settings' && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-rose-400/45 bg-red-900/25 px-3.5 py-2.5 text-[13px] text-rose-200">
                <span>{error}</span>
                <button
                  className="btn btn-sm"
                  onClick={() => void navigate({ to: '/settings' })}
                >
                  <SettingsIcon size={13} /> Open Settings
                </button>
              </div>
            )}

            {(stats || pathname === '/settings' || pathname === '/profile') && <Outlet />}
          </main>
        </div>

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
      </div>
    </DashboardContext.Provider>
  );
}
