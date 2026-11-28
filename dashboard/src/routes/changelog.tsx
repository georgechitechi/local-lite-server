import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { ChangeLog } from '../pages/ChangeLog';

export const Route = createFileRoute('/changelog')({
  component: ChangeLogRoute,
});

function ChangeLogRoute() {
  const { stats, token, setError, loadStats } = useDashboard();
  if (!stats) return null;
  return (
    <ChangeLog
      stats={stats}
      token={token}
      onError={setError}
      onRefreshStats={loadStats}
    />
  );
}
