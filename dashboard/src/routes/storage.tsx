import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { Storage } from '../pages/Storage';

export const Route = createFileRoute('/storage')({
  component: StorageRoute,
});

function StorageRoute() {
  const { token, setError, showToast } = useDashboard();
  return <Storage token={token} onError={setError} onToast={showToast} />;
}
