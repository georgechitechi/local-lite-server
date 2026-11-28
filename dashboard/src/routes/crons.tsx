import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { Crons } from '../pages/Crons';

export const Route = createFileRoute('/crons')({
  component: CronsRoute,
});

function CronsRoute() {
  const { token, setError } = useDashboard();
  return <Crons token={token} onError={setError} />;
}
