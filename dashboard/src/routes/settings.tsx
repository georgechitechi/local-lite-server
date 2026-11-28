import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { Settings } from '../pages/Settings';

export const Route = createFileRoute('/settings')({
  component: SettingsRoute,
});

function SettingsRoute() {
  const { token, setToken, autoRefresh, setAutoRefresh, stats, onLogout } =
    useDashboard();
  return (
    <Settings
      token={token}
      onSaveToken={setToken}
      autoRefresh={autoRefresh}
      onToggleAutoRefresh={setAutoRefresh}
      stats={stats}
      onLogout={() => onLogout(false)}
    />
  );
}
