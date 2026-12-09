import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AuthLayout } from '../../layouts/AuthLayout';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/FormControls';
import { apiRequest } from '../../lib/api';

export function ForgotPasswordPage() {
  const [organizationSlug, setOrganizationSlug] = useState('vertex');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [doneMessage, setDoneMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ organizationSlug, email }),
      });
      setDoneMessage(res.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Password Recovery"
      subtitle="Enter your organization workspace and email to receive reset instructions"
    >
      {doneMessage ? (
        <div className="space-y-4">
          <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800">
            {doneMessage}
          </div>
          <Link to="/auth/reset-password" className="block text-center text-xs font-semibold text-blue-700 hover:underline">
            Have a reset token? Reset Password
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Organization Slug"
            value={organizationSlug}
            onChange={(e) => setOrganizationSlug(e.target.value)}
            required
          />
          <Input
            label="Email Address"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Button type="submit" loading={loading} className="w-full">
            Send Recovery Instructions
          </Button>
          <p className="text-center text-xs text-slate-600">
            <Link to="/auth/login" className="font-semibold text-blue-700 hover:underline">
              Back to Sign In
            </Link>
          </p>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
      });
      setMessage(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout title="Set New Password" subtitle="Paste your recovery token and choose a strong password">
      {error && (
        <div className="mb-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
          {error}
        </div>
      )}
      {message ? (
        <div className="space-y-3">
          <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
            {message}
          </div>
          <Link to="/auth/login" className="block text-center text-xs font-semibold text-blue-700 hover:underline">
            Proceed to Sign In
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input label="Recovery Token" value={token} onChange={(e) => setToken(e.target.value)} required />
          <Input
            label="New Password"
            type="password"
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
          <Button type="submit" loading={loading} className="w-full">
            Update Password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
