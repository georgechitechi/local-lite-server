import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { EnvVars } from '../pages/EnvVars';

export const Route = createFileRoute('/env')({
  component: EnvRoute,
});

function EnvRoute() {
  const { token, setError, showToast } = useDashboard();
  return <EnvVars token={token} onError={setError} onToast={showToast} />;
}
