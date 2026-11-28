import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { Commands } from '../pages/Commands';

export const Route = createFileRoute('/commands')({
  component: CommandsRoute,
});

function CommandsRoute() {
  const { stats, token } = useDashboard();
  if (!stats) return null;
  return <Commands stats={stats} token={token} />;
}
