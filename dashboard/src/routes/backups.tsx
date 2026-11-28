import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { Backups } from '../pages/Backups';

export const Route = createFileRoute('/backups')({
  component: BackupsRoute,
});

function BackupsRoute() {
  const { token, setError, showToast } = useDashboard();
  return <Backups token={token} onError={setError} onToast={showToast} />;
}
