import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { Overview } from '../pages/Overview';

export const Route = createFileRoute('/')({
  component: IndexRoute,
});

function IndexRoute() {
  const { stats, token, showToast, setSelectedTable } = useDashboard();
  const navigate = useNavigate();
  if (!stats) return null;
  return (
    <Overview
      stats={stats}
      token={token}
      onToast={showToast}
      onOpenTable={(tbl) => {
        setSelectedTable(tbl);
        void navigate({ to: '/data' });
      }}
    />
  );
}
