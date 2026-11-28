import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { setStoredToken } from '../api';

type AuthView = 'login' | 'signup' | 'forgot' | 'reset' | 'bootstrap';

interface LoginGateProps {
  externalError?: string;
  onAuthenticated: (info: {
    token?: string;
    email?: string | null;
    consoleRole?: string | null;
  }) => void;
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '10px 12px',
  borderRadius: 10,
  border: '1px solid var(--border)',
  background: 'rgba(7, 11, 18, 0.72)',
  color: 'var(--text)',
  fontSize: 14,
  outline: 'none',
};

const primaryBtnStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 14px',
  borderRadius: 10,
  border: 'none',
  background: '#a78bfa',
  color: '#ffffff',
  fontSize: 14,
  fontWeight: 600,
  cursor: 'pointer',
};

const secondaryBtnStyle: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'transparent',
  color: 'var(--text)',
  fontSize: 12,
  cursor: 'pointer',
};

const linkBtnStyle: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  padding: 0,
  color: '#93c5fd',
  textDecoration: 'underline',
  cursor: 'pointer',
  fontSize: 13,
};

function PasswordInput({
  value,
  onChange,
  placeholder,
  required,
  autoComplete,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  required?: boolean;
  autoComplete?: string;
  autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
      <input
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        style={{ ...inputStyle, paddingRight: 38 }}
      />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? 'Hide password' : 'Show password'}
        style={{
          position: 'absolute',
          right: 10,
          background: 'transparent',
          border: 'none',
          color: 'var(--muted)',
          cursor: 'pointer',
          padding: 4,
          display: 'grid',
          placeItems: 'center',
        }}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

export function LoginGate({ externalError, onAuthenticated }: LoginGateProps) {
  const [view, setView] = useState<AuthView>('login');
  const [hasAdmins, setHasAdmins] = useState<boolean>(true);
  const [allowSignup, setAllowSignup] = useState<boolean>(false);
  const [checking, setChecking] = useState<boolean>(true);

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [secretInput, setSecretInput] = useState('');
  const [otp, setOtp] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch('/admin/login?format=json', {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
      .then((r) => r.json())
      .then((data: any) => {
        if (cancelled) return;
        if (data?.authenticated) {
          onAuthenticated({
            email: data.email ?? null,
            consoleRole: data.consoleRole ?? null,
          });
          return;
        }
        const has = Boolean(data?.hasConsoleAdmins);
        setHasAdmins(has);
        setAllowSignup(Boolean(data?.allowConsoleSignup));
        if (!has) setView('bootstrap');
      })
      .catch(() => {
        // Ignore probe failures and keep login view
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onAuthenticated]);

  const switchView = (next: AuthView) => {
    setError('');
    setNotice('');
    setView(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (view === 'forgot') {
        const res = await fetch('/auth/local/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim().toLowerCase() }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          message?: string;
        };
        if (!res.ok) {
          setError(data.error || 'Could not send reset code.');
          return;
        }
        setNotice(
          data.message || 'Check your email for the 6-digit verification code.',
        );
        setView('reset');
        return;
      }

      if (view === 'reset') {
        const res = await fetch('/auth/local/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email.trim().toLowerCase(),
            otp: otp.trim(),
            newPassword: password,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(data.error || 'Could not reset password.');
          return;
        }
        setOtp('');
        setPassword('');
        setView('login');
        setNotice('Password updated. Sign in with your new password.');
        return;
      }

      const payload: Record<string, string> = {
        email: email.trim().toLowerCase(),
        password,
      };
      if (view === 'signup') {
        payload.action = 'signup';
        if (displayName.trim()) payload.displayName = displayName.trim();
      } else if (view === 'bootstrap') {
        payload.action = 'bootstrap';
        payload.secret = secretInput.trim();
      }

      const res = await fetch('/admin/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        email?: string;
        consoleRole?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Invalid console credentials.');
        return;
      }
      setStoredToken('');
      onAuthenticated({
        token: '',
        email: data.email ?? email.trim().toLowerCase(),
        consoleRole: data.consoleRole ?? null,
      });
    } catch (err: any) {
      setError(err?.message || 'Could not reach server.');
    } finally {
      setLoading(false);
    }
  };

  const heading =
    view === 'forgot'
      ? 'Reset Password'
      : view === 'reset'
        ? 'Enter Verification Code'
        : view === 'bootstrap'
          ? 'First-Time Setup'
          : view === 'signup'
            ? 'Create Account'
            : 'Server Console';

  const subtitle =
    view === 'forgot'
      ? 'Enter your admin email to receive a 6-digit reset code.'
      : view === 'reset'
        ? 'Enter the 6-digit code sent to your email and choose a new password.'
        : view === 'bootstrap'
          ? 'Create your first admin account using your server APP_SECRET.'
          : view === 'signup'
            ? 'Create an account to launch and manage your own projects.'
            : 'Sign in with your admin email and password.';

  const displayedError = error || externalError;

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          width: '100%',
          maxWidth: 400,
          background: 'var(--card)',
          border: '1px solid var(--border)',
          borderRadius: 16,
          padding: 28,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: '#a78bfa',
              letterSpacing: 0.8,
              textTransform: 'uppercase',
              marginBottom: 6,
            }}
          >
            local-lite-server
          </div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>
            {heading}
          </h1>
          <p
            style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--muted)' }}
          >
            {subtitle}
          </p>
        </div>

        {displayedError && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              background: 'rgba(248, 113, 113, 0.12)',
              border: '1px solid rgba(248, 113, 113, 0.35)',
              color: 'var(--bad)',
              fontSize: 13,
            }}
          >
            {displayedError}
          </div>
        )}

        {notice && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              background: 'rgba(52, 211, 153, 0.12)',
              border: '1px solid rgba(52, 211, 153, 0.35)',
              color: 'var(--ok)',
              fontSize: 13,
            }}
          >
            {notice}
          </div>
        )}

        <input
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="email"
          autoFocus
          style={inputStyle}
        />

        {view === 'reset' && (
          <input
            type="text"
            inputMode="numeric"
            placeholder="6-digit code"
            value={otp}
            onChange={(e) => setOtp(e.target.value)}
            required
            style={inputStyle}
          />
        )}

        {view === 'signup' && (
          <input
            type="text"
            placeholder="Name (optional)"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            style={inputStyle}
          />
        )}

        {(view === 'login' ||
          view === 'signup' ||
          view === 'reset' ||
          view === 'bootstrap') && (
          <PasswordInput
            placeholder={view === 'reset' ? 'New password' : 'Password'}
            value={password}
            onChange={setPassword}
            required
            autoComplete={
              view === 'login' ? 'current-password' : 'new-password'
            }
          />
        )}

        {view === 'bootstrap' && (
          <PasswordInput
            placeholder="APP_SECRET"
            value={secretInput}
            onChange={setSecretInput}
            required
          />
        )}

        <button
          type="submit"
          disabled={loading || checking}
          style={{
            ...primaryBtnStyle,
            opacity: loading || checking ? 0.65 : 1,
          }}
        >
          {loading
            ? 'Please wait...'
            : view === 'forgot'
              ? 'Send Reset Code'
              : view === 'reset'
                ? 'Reset Password'
                : view === 'bootstrap'
                  ? 'Create Admin & Sign In'
                  : view === 'signup'
                    ? 'Create Account'
                    : 'Sign In'}
        </button>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            paddingTop: 2,
          }}
        >
          {view === 'login' ? (
            <>
              <button
                type="button"
                onClick={() => switchView('forgot')}
                style={linkBtnStyle}
              >
                Forgot password?
              </button>
              <div style={{ display: 'flex', gap: 10 }}>
                {allowSignup && (
                  <button
                    type="button"
                    onClick={() => switchView('signup')}
                    style={linkBtnStyle}
                  >
                    Create account
                  </button>
                )}
                {!hasAdmins && (
                  <button
                    type="button"
                    onClick={() => switchView('bootstrap')}
                    style={linkBtnStyle}
                  >
                    First-time setup
                  </button>
                )}
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => switchView('login')}
              style={secondaryBtnStyle}
            >
              Back to Sign In
            </button>
          )}
        </div>
      </form>
    </main>
  );
}
