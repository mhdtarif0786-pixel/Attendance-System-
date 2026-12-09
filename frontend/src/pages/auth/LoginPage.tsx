import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, KeyRound } from 'lucide-react';
import { AuthLayout } from '../../layouts/AuthLayout';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/FormControls';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest, setCsrfToken } from '../../lib/api';

const loginSchema = z.object({
  organizationSlug: z.string().min(1, 'Organization workspace code is required'),
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export function LoginPage() {
  const navigate = useNavigate();
  const { refreshAuth } = useAuth();
  const [serverError, setServerError] = useState('');
  const [mfaStep, setMfaStep] = useState(false);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaLoading, setMfaLoading] = useState(false);
  const [orgBranding, setOrgBranding] = useState<{
    name: string;
    type: string;
    logoUrl?: string | null;
  } | null>(null);
  const [orgs, setOrgs] = useState<Array<{ slug: string; name: string; type: string }>>([]);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { organizationSlug: 'vertex', email: '', password: '' },
  });

  const slugValue = watch('organizationSlug');

  useEffect(() => {
    apiRequest<{ organizations: Array<{ slug: string; name: string; type: string }> }>(
      '/api/auth/organizations',
    )
      .then((res) => setOrgs(res.organizations))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const clean = slugValue?.trim().toLowerCase();
    if (!clean || clean.length < 2) {
      setOrgBranding(null);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest<{ organization: { name: string; type: string; logoUrl?: string | null } }>(
        `/api/auth/org-lookup/${encodeURIComponent(clean)}`,
      )
        .then((res) => setOrgBranding(res.organization))
        .catch(() => setOrgBranding(null));
    }, 250);
    return () => clearTimeout(timer);
  }, [slugValue]);

  const onSubmit = async (values: LoginFormValues) => {
    setServerError('');
    try {
      const res = await apiRequest<{
        mfaRequired: boolean;
        csrfToken: string;
        user: { isAdminPortalAllowed: boolean };
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(values),
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      if (res.mfaRequired) {
        setMfaStep(true);
        return;
      }
      await refreshAuth();
      navigate(res.user.isAdminPortalAllowed ? '/admin/dashboard' : '/portal/dashboard');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Unable to sign in');
    }
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError('');
    setMfaLoading(true);
    try {
      await apiRequest('/api/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ code: mfaCode }),
      });
      await refreshAuth();
      const me = await apiRequest<{ user: { isAdminPortalAllowed: boolean } }>('/api/auth/me');
      navigate(me.user.isAdminPortalAllowed ? '/admin/dashboard' : '/portal/dashboard');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'MFA verification failed');
    } finally {
      setMfaLoading(false);
    }
  };

  return (
    <AuthLayout
      title={mfaStep ? 'Two-Factor Verification' : 'Sign in to your account'}
      subtitle={
        mfaStep
          ? 'Enter the 6-digit code from your authenticator app'
          : 'Select your organization workspace and enter your credentials'
      }
      orgBranding={orgBranding}
    >
      {serverError && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{serverError}</span>
        </div>
      )}

      {mfaStep ? (
        <form onSubmit={handleMfaVerify} className="space-y-4">
          <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md p-3">
            <KeyRound className="h-4 w-4 text-blue-700 shrink-0" />
            <span>Administrator MFA protection is active on this account.</span>
          </div>
          <Input
            label="Authenticator Code"
            name="mfaCode"
            placeholder="000000"
            maxLength={6}
            value={mfaCode}
            onChange={(e) => setMfaCode(e.target.value)}
            required
          />
          <Button type="submit" loading={mfaLoading} className="w-full">
            Verify &amp; Continue
          </Button>
        </form>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <div className="space-y-1">
            <Input
              label="Organization Workspace Slug"
              placeholder="e.g. vertex or oakridge"
              error={errors.organizationSlug?.message}
              {...register('organizationSlug')}
            />
            {orgs.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {orgs.slice(0, 4).map((o) => (
                  <button
                    key={o.slug}
                    type="button"
                    onClick={() => setValue('organizationSlug', o.slug)}
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      slugValue?.toLowerCase() === o.slug
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {o.name} ({o.slug})
                  </button>
                ))}
              </div>
            )}
          </div>

          <Input
            label="Email Address"
            type="email"
            autoComplete="email"
            placeholder="you@organization.com"
            error={errors.email?.message}
            {...register('email')}
          />

          <Input
            label="Password"
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            error={errors.password?.message}
            {...register('password')}
          />

          <div className="flex items-center justify-between text-xs">
            <Link to="/auth/forgot-password" className="font-medium text-blue-700 hover:underline">
              Forgot password?
            </Link>
            <Link to="/auth/register" className="text-slate-600 hover:text-slate-900">
              New member? Register
            </Link>
          </div>

          <Button type="submit" loading={isSubmitting} className="w-full">
            Sign In
          </Button>

          <div className="border-t border-slate-100 pt-4 text-center text-xs text-slate-600">
            Setting up a new school or company?{' '}
            <Link to="/auth/register-org" className="font-semibold text-blue-700 hover:underline">
              Register Organization
            </Link>
          </div>
        </form>
      )}
    </AuthLayout>
  );
}
