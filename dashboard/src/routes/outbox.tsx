import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { Outbox } from '../pages/Outbox';

export const Route = createFileRoute('/outbox')({
  component: OutboxRoute,
});

function OutboxRoute() {
  const { token, setError } = useDashboard();
  return <Outbox token={token} onError={setError} />;
}
