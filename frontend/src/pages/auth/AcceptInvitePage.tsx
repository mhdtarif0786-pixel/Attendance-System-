import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AuthLayout } from '../../layouts/AuthLayout';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/FormControls';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest, setCsrfToken } from '../../lib/api';

export function AcceptInvitePage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { refreshAuth } = useAuth();
  const [inviteInfo, setInviteInfo] = useState<{
    email: string;
    organization: { name: string; type: string };
    role: { code: string; name: string; isAdminPortalRole: boolean };
  } | null>(null);
  const [error, setError] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!token) return;
    apiRequest<{ invitation: typeof inviteInfo }>(`/api/auth/invitations/${encodeURIComponent(token)}`)
      .then((res) => setInviteInfo(res.invitation))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Invalid invitation'));
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await apiRequest<{
        csrfToken: string;
        user: { isAdminPortalAllowed: boolean };
      }>('/api/auth/invitations/accept', {
        method: 'POST',
        body: JSON.stringify({ token, firstName, lastName, password }),
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      await refreshAuth();
      navigate(res.user.isAdminPortalAllowed ? '/admin/dashboard' : '/portal/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not accept invitation');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Accept Organization Invitation"
      subtitle="Complete your profile to activate your assigned role"
      orgBranding={inviteInfo?.organization ?? null}
    >
      {error && (
        <div className="mb-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
          {error}
        </div>
      )}
      {inviteInfo ? (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
            <p>
              <span className="text-slate-500">Invited Email:</span>{' '}
              <span className="font-medium text-slate-900">{inviteInfo.email}</span>
            </p>
            <p>
              <span className="text-slate-500">Assigned Role:</span>{' '}
              <span className="font-semibold text-blue-700">{inviteInfo.role.name}</span>
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="First Name" value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
            <Input label="Last Name" value={lastName} onChange={(e) => setLastName(e.target.value)} required />
          </div>
          <Input
            label="Choose Password"
            type="password"
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <Button type="submit" loading={submitting} className="w-full">
            Activate Account
          </Button>
        </form>
      ) : (
        !error && <p className="text-sm text-slate-500">Loading invitation details...</p>
      )}
    </AuthLayout>
  );
}
