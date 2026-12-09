import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle } from 'lucide-react';
import { AuthLayout } from '../../layouts/AuthLayout';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/FormControls';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest, setCsrfToken } from '../../lib/api';

const schema = z.object({
  organizationName: z.string().min(2, 'Organization name is required'),
  slug: z
    .string()
    .min(2, 'Workspace slug is required')
    .regex(/^[a-z0-9-]+$/, 'Lowercase letters, numbers, and hyphens only'),
  type: z.enum(['SCHOOL', 'COLLEGE', 'UNIVERSITY', 'COMPANY']),
  timezone: z.string().min(2),
  ownerFirstName: z.string().min(1, 'First name is required'),
  ownerLastName: z.string().min(1, 'Last name is required'),
  ownerEmail: z.string().email('Valid email is required'),
  ownerPassword: z.string().min(8, 'Minimum 8 characters'),
});

type FormValues = z.infer<typeof schema>;

export function RegisterOrgPage() {
  const navigate = useNavigate();
  const { refreshAuth } = useAuth();
  const [serverError, setServerError] = useState('');

  const [slugTouched, setSlugTouched] = useState(false);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { type: 'COMPANY', timezone: 'UTC' },
  });

  const orgNameValue = watch('organizationName');
  useEffect(() => {
    if (slugTouched || !orgNameValue) return;
    const generated = orgNameValue
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50);
    setValue('slug', generated, { shouldValidate: generated.length >= 2 });
  }, [orgNameValue, slugTouched, setValue]);

  const onSubmit = async (values: FormValues) => {
    setServerError('');
    try {
      const res = await apiRequest<{ csrfToken: string }>('/api/auth/register-organization', {
        method: 'POST',
        body: JSON.stringify(values),
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      await refreshAuth();
      navigate('/admin/dashboard');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Organization registration failed');
    }
  };

  return (
    <AuthLayout
      title="Register Your Organization"
      subtitle="Provision an isolated workspace for your school, college, university, or company."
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

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-3.5" noValidate>
        <Input
          label="Organization Name"
          placeholder="Acme Corporation or Lincoln High School"
          error={errors.organizationName?.message}
          {...register('organizationName')}
        />
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Workspace Slug"
            placeholder="acme-corp"
            error={errors.slug?.message}
            {...register('slug', {
              onChange: () => setSlugTouched(true),
            })}
          />
          <Select label="Organization Type" error={errors.type?.message} {...register('type')}>
            <option value="COMPANY">Company / Corporate</option>
            <option value="SCHOOL">School</option>
            <option value="COLLEGE">College</option>
            <option value="UNIVERSITY">University</option>
          </Select>
        </div>
        <Input
          label="Timezone (IANA)"
          placeholder="UTC, America/New_York, Asia/Kolkata"
          error={errors.timezone?.message}
          {...register('timezone')}
        />
        <div className="border-t border-slate-100 pt-3">
          <p className="text-xs font-semibold text-slate-700 mb-2">Organization Owner Account</p>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="First Name"
              error={errors.ownerFirstName?.message}
              {...register('ownerFirstName')}
            />
            <Input
              label="Last Name"
              error={errors.ownerLastName?.message}
              {...register('ownerLastName')}
            />
          </div>
        </div>
        <Input
          label="Owner Email"
          type="email"
          error={errors.ownerEmail?.message}
          {...register('ownerEmail')}
        />
        <Input
          label="Owner Password"
          type="password"
          placeholder="Minimum 8 characters"
          error={errors.ownerPassword?.message}
          {...register('ownerPassword')}
        />

        <Button type="submit" loading={isSubmitting} className="w-full">
          Create Workspace &amp; Open Admin Portal
        </Button>

        <p className="text-center text-xs text-slate-600 pt-2">
          Already registered?{' '}
          <Link to="/auth/login" className="font-semibold text-blue-700 hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
