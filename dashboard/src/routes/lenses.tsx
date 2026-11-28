import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { Lenses } from '../pages/Lenses';

export const Route = createFileRoute('/lenses')({
  component: LensesRoute,
});

function LensesRoute() {
  const { stats, token } = useDashboard();
  if (!stats) return null;
  return <Lenses stats={stats} token={token} />;
}
