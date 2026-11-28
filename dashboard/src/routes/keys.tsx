import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { AuthKeys } from '../pages/AuthKeys';

export const Route = createFileRoute('/keys')({
  component: KeysRoute,
});

function KeysRoute() {
  const { token, setError } = useDashboard();
  return <AuthKeys token={token} onError={setError} />;
}
