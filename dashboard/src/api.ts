import { useCallback, useEffect, useState } from 'react';

export interface StatsPayload {
  server: {
    uptimeMs: number;
    dialect: string;
    multiInstance: boolean;
    nodeVersion: string;
    memoryMb: number;
  };
  sync: {
    checkpoint: number;
    compactedFloor: number;
    changeLogCount: number;
  };
  outbox: {
    pending: number;
    delivered: number;
    deadLetter: number;
  };
  ws: {
    connectedClients: number;
    activeLensSubs: number;
    presenceRooms: number;
    presenceMembers: number;
  };
  tables: Array<{ name: string; count: number }>;
  commands: Array<{ name: string; isolation: string }>;
  lenses: string[];
  projections: string[];
}

export function getStoredToken(): string {
  const fromQuery = new URLSearchParams(window.location.search).get('token');
  if (fromQuery) {
    sessionStorage.setItem('lls_stats_token', fromQuery);
    return fromQuery;
  }
  return sessionStorage.getItem('lls_stats_token') ?? '';
}

export function setStoredToken(token: string) {
  sessionStorage.setItem('lls_stats_token', token.trim());
}

export function getActiveProject(): string {
  return sessionStorage.getItem('lls_active_project') ?? '';
}

export function setActiveProject(slug: string) {
  if (slug) sessionStorage.setItem('lls_active_project', slug);
  else sessionStorage.removeItem('lls_active_project');
}

export async function apiFetch<T = any>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token.trim()) headers.Authorization = `Bearer ${token.trim()}`;
  const project = getActiveProject();
  if (project && !path.startsWith('/api/projects')) {
    headers['X-Project'] = project;
  }
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, { ...init, credentials: 'include', headers });
  const data = (await res.json().catch(() => ({}))) as T & {
    error?: string;
    rejected?: boolean;
  };
  if (!res.ok && !data.rejected) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

/** Shared fetch-on-mount / reload hook with unified error reporting. */
export function useDashboardData<T>(
  path: string | null,
  token: string,
  initial: T,
  fallbackError: string,
  onError: (msg: string) => void,
): [T, () => Promise<void>] {
  const [data, setData] = useState<T>(initial);
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      setData(await apiFetch<T>(path, token));
      onError('');
    } catch (e: any) {
      onError(e?.message || fallbackError);
    }
  }, [path, token, fallbackError, onError]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return [data, reload];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function downloadWithAuth(
  url: string,
  token: string,
  filename: string,
): Promise<void> {
  const headers: Record<string, string> = {};
  if (token.trim()) headers.Authorization = `Bearer ${token.trim()}`;
  const res = await fetch(url, { credentials: 'include', headers });
  if (!res.ok) throw new Error('Download failed');
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(objectUrl);
}
