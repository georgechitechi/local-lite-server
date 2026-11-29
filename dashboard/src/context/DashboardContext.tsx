import { createContext, useContext } from 'react';
import type { StatsPayload } from '../api';
import type { DashboardConfig } from '../config';

export interface DashboardContextValue {
  config: DashboardConfig;
  token: string;
  setToken: (next: string) => void;
  stats: StatsPayload | null;
  error: string;
  setError: (msg: string) => void;
  autoRefresh: boolean;
  setAutoRefresh: (next: boolean) => void;
  showDeleted: boolean;
  setShowDeleted: (next: boolean) => void;
  showToast: (msg: string) => void;
  loadStats: (force?: boolean) => Promise<void>;
  onLogout: (allDevices?: boolean) => Promise<void>;
  selectedTable?: string;
  setSelectedTable: (table?: string) => void;
}

export const DashboardContext = createContext<DashboardContextValue | null>(null);

export function useDashboard(): DashboardContextValue {
  const ctx = useContext(DashboardContext);
  if (!ctx) throw new Error('useDashboard must be used inside DashboardContext');
  return ctx;
}
