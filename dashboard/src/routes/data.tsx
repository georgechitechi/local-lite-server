import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { DataBrowser } from '../pages/DataBrowser';

export const Route = createFileRoute('/data')({
  component: DataRoute,
});

function DataRoute() {
  const { stats, token, setError, selectedTable, showDeleted, config } = useDashboard();
  if (!stats) return null;
  return (
    <DataBrowser
      stats={stats}
      token={token}
      onError={setError}
      initialTable={selectedTable}
      includeDeleted={showDeleted}
      config={config}
    />
  );
}
