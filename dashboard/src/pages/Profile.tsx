import { useEffect, useState } from 'react';
import { Check, KeyRound, LogOut, Shield, User } from 'lucide-react';
import { apiFetch, useDashboardData } from '../api';
import { PageCard } from '../components/PageCard';

interface ProfileData {
  id: string | null;
  email: string;
  displayName: string;
  consoleRole: string;
  createdAt: number | null;
  updatedAt: number | null;
}

export function Profile({
  token,
  onError,
  onToast,
  onLogout,
}: {
  token: string;
  onError: (msg: string) => void;
  onToast?: (msg: string) => void;
  onLogout: (allDevices?: boolean) => Promise<void>;
}) {
  const [{ profile }, load] = useDashboardData<{ profile: ProfileData | null }>(
    '/api/profile',
    token,
    { profile: null },
    'Failed to load profile',
    onError,
  );

  const [displayName, setDisplayName] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    if (profile) setDisplayName(profile.displayName || '');
  }, [profile]);

  const saveDisplayName = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch('/api/profile', token, {
        method: 'POST',
        body: JSON.stringify({ displayName }),
      });
      onToast?.('Profile updated');
      await load();
    } catch (err: any) {
      onError(err?.message || 'Failed to update profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      onError('New passwords do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      await apiFetch('/api/profile', token, {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onError('');
      onToast?.('Password updated');
    } catch (err: any) {
      onError(err?.message || 'Failed to update password');
    } finally {
      setSavingPassword(false);
    }
  };

  const initials = (profile?.displayName || profile?.email || 'A')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="space-y-4">
      <PageCard
        title="My Profile"
        subtitle={profile?.email || 'Loading account...'}
        icon={<User size={16} />}
        actions={
          <div className="flex items-center gap-2">
            <button
              className="btn btn-sm"
              onClick={() => void onLogout(true)}
            >
              <LogOut size={13} /> Sign Out All Sessions
            </button>
            <button
              className="btn btn-danger btn-sm"
              onClick={() => void onLogout(false)}
            >
              <LogOut size={13} /> Sign Out
            </button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-4">
          <div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-[#38bdf8]/40 bg-[#38bdf8]/15 text-lg font-bold text-[#38bdf8]">
            {initials}
          </div>
          <div className="space-y-1 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-base font-semibold text-[#e6edf7]">
                {profile?.displayName || profile?.email || '—'}
              </span>
              {profile?.consoleRole && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#38bdf8]/35 bg-[#38bdf8]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#38bdf8]">
                  <Shield size={11} /> {profile.consoleRole}
                </span>
              )}
            </div>
            <div className="font-mono text-[#8a9bb5]">{profile?.email}</div>
            {profile?.createdAt && (
              <div className="text-[#8a9bb5]">
                Member since {new Date(profile.createdAt).toLocaleDateString()}
              </div>
            )}
          </div>
        </div>
      </PageCard>

      {profile?.id && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <PageCard
            title="Account Details"
            subtitle="Update your display name"
            icon={<User size={16} />}
          >
            <form onSubmit={saveDisplayName} className="space-y-3">
              <label className="grid gap-1.5 text-xs">
                <span className="text-[#8a9bb5]">Email</span>
                <input
                  className="input opacity-70"
                  value={profile.email}
                  disabled
                />
              </label>
              <label className="grid gap-1.5 text-xs">
                <span className="text-[#8a9bb5]">Display Name</span>
                <input
                  className="input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                />
              </label>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={savingProfile}
              >
                <Check size={14} /> {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
            </form>
          </PageCard>

          <PageCard
            title="Change Password"
            subtitle="Update your console sign-in password"
            icon={<KeyRound size={16} />}
          >
            <form onSubmit={changePassword} className="space-y-3">
              <label className="grid gap-1.5 text-xs">
                <span className="text-[#8a9bb5]">Current Password</span>
                <input
                  className="input"
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </label>
              <label className="grid gap-1.5 text-xs">
                <span className="text-[#8a9bb5]">New Password (min 8 chars)</span>
                <input
                  className="input"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </label>
              <label className="grid gap-1.5 text-xs">
                <span className="text-[#8a9bb5]">Confirm New Password</span>
                <input
                  className="input"
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={savingPassword}
              >
                <KeyRound size={14} /> {savingPassword ? 'Updating...' : 'Update Password'}
              </button>
            </form>
          </PageCard>
        </div>
      )}
    </div>
  );
}
