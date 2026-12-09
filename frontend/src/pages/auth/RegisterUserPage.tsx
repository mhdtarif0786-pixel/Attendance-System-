import { useState } from 'react';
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
  organizationSlug: z.string().min(2, 'Workspace slug is required'),
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().min(1, 'Last name is required'),
  email: z.string().email('Valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  roleCode: z.enum(['STUDENT', 'EMPLOYEE', 'STAFF']),
  code: z.string().optional(),
});

type FormValues = z.infer<typeof schema>;

export function RegisterUserPage() {
  const navigate = useNavigate();
  const { refreshAuth } = useAuth();
  const [serverError, setServerError] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { roleCode: 'EMPLOYEE', organizationSlug: 'vertex' },
  });

  const onSubmit = async (values: FormValues) => {
    setServerError('');
    try {
      const res = await apiRequest<{ csrfToken: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(values),
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      await refreshAuth();
      navigate('/portal/dashboard');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Registration failed');
    }
  };

  return (
    <AuthLayout
      title="Create Member Account"
      subtitle="Join an existing school or company workspace. Admin & Teacher roles require an administrator invitation."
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
          label="Organization Slug"
          placeholder="e.g. vertex or oakridge"
          error={errors.organizationSlug?.message}
          {...register('organizationSlug')}
        />
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="First Name"
            error={errors.firstName?.message}
            {...register('firstName')}
          />
          <Input
            label="Last Name"
            error={errors.lastName?.message}
            {...register('lastName')}
          />
        </div>
        <Input
          label="Email Address"
          type="email"
          error={errors.email?.message}
          {...register('email')}
        />
        <div className="grid grid-cols-2 gap-3">
          <Select label="Account Type" error={errors.roleCode?.message} {...register('roleCode')}>
            <option value="EMPLOYEE">Employee</option>
            <option value="STUDENT">Student</option>
            <option value="STAFF">Staff</option>
          </Select>
          <Input
            label="ID / Roll Code (Optional)"
            placeholder="EMP-204 / STU-88"
            {...register('code')}
          />
        </div>
        <Input
          label="Password"
          type="password"
          placeholder="Minimum 8 characters"
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" loading={isSubmitting} className="w-full">
          Register Account
        </Button>
        <p className="text-center text-xs text-slate-600 pt-2">
          Already have an account?{' '}
          <Link to="/auth/login" className="font-semibold text-blue-700 hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
