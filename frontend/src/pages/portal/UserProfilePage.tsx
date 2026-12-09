import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { UserLayout } from '../../layouts/UserLayout';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Input } from '../../components/ui/FormControls';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';

export function UserProfilePage() {
  const { user, refreshAuth } = useAuth();
  const [feedback, setFeedback] = useState('');
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');

  const updateProfile = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await apiRequest('/api/portal/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        firstName: form.get('firstName'),
        lastName: form.get('lastName'),
        phone: form.get('phone') || null,
      }),
    });
    await refreshAuth();
    setFeedback('Profile updated.');
  };

  const changePassword = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await apiRequest('/api/portal/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: form.get('currentPassword'),
          newPassword: form.get('newPassword'),
        }),
      });
      e.currentTarget.reset();
      setFeedback('Password changed successfully.');
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Password change failed');
    }
  };

  const startMfaSetup = async () => {
    const res = await apiRequest<{ secret: string; otpauthUrl: string }>('/api/auth/mfa/setup', {
      method: 'POST',
    });
    setMfaSetup(res);
  };

  const enableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode }),
      });
      setMfaSetup(null);
      setTotpCode('');
      await refreshAuth();
      setFeedback('Two-factor authentication enabled.');
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Invalid TOTP code');
    }
  };

  return (
    <UserLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Profile &amp; Account Security</h1>
          <p className="text-xs text-slate-500">
            Update personal details, change password, and manage authenticator MFA
          </p>
        </div>

        {feedback && (
          <div className="rounded-md border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs text-teal-800">
            {feedback}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card title="Personal Profile">
            <form onSubmit={updateProfile} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <Input label="First Name" name="firstName" defaultValue={user?.firstName} required />
                <Input label="Last Name" name="lastName" defaultValue={user?.lastName} required />
              </div>
              <Input label="Email" value={user?.email ?? ''} disabled />
              <Input label="Phone" name="phone" defaultValue={user?.phone ?? ''} />
              <Button type="submit">Save Profile</Button>
            </form>
          </Card>

          <Card title="Change Password">
            <form onSubmit={changePassword} className="space-y-3.5">
              <Input label="Current Password" name="currentPassword" type="password" required />
              <Input label="New Password" name="newPassword" type="password" minLength={8} required />
              <Button type="submit" variant="secondary">
                Update Password
              </Button>
            </form>
          </Card>
        </div>

        <Card title="Multi-Factor Authentication (TOTP)" actions={<ShieldCheck className="h-4 w-4 text-teal-700" />}>
          {user?.mfaEnabled ? (
            <p className="text-xs text-emerald-700 font-medium">
              Authenticator MFA is currently enabled on your account.
            </p>
          ) : mfaSetup ? (
            <form onSubmit={enableMfa} className="space-y-3 max-w-md text-xs">
              <p className="text-slate-600">
                Add this Base32 secret to Google Authenticator, Authy, or 1Password:
              </p>
              <code className="block rounded border border-slate-200 bg-slate-50 p-2.5 font-mono font-semibold select-all">
                {mfaSetup.secret}
              </code>
              <Input
                label="Enter 6-digit verification code"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                maxLength={6}
                required
              />
              <Button type="submit">Verify &amp; Enable MFA</Button>
            </form>
          ) : (
            <div className="flex items-center justify-between text-xs">
              <p className="text-slate-600">
                Protect your account with a 6-digit time-based one-time password (TOTP).
              </p>
              <Button variant="secondary" onClick={() => void startMfaSetup()}>
                Configure MFA
              </Button>
            </div>
          )}
        </Card>
      </div>
    </UserLayout>
  );
}
