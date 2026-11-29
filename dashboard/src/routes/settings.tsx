import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { Settings } from '../pages/Settings';

export const Route = createFileRoute('/settings')({
  component: SettingsRoute,
});

function SettingsRoute() {
  const { token, autoRefresh, setAutoRefresh, showDeleted, setShowDeleted, stats, onLogout, showToast } =
    useDashboard();
  return (
    <Settings
      token={token}
      autoRefresh={autoRefresh}
      onToggleAutoRefresh={setAutoRefresh}
      showDeleted={showDeleted}
      onToggleShowDeleted={setShowDeleted}
      stats={stats}
      onLogout={onLogout}
      onToast={showToast}
    />
  );
}
