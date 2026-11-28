import { createFileRoute } from '@tanstack/react-router';
import { useDashboard } from '../context/DashboardContext';
import { Profile } from '../pages/Profile';

export const Route = createFileRoute('/profile')({
  component: ProfileRoute,
});

function ProfileRoute() {
  const { token, setError, showToast, onLogout } = useDashboard();
  return (
    <Profile
      token={token}
      onError={setError}
      onToast={showToast}
      onLogout={onLogout}
    />
  );
}
