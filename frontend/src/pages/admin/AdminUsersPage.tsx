import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Download, Upload, UserPlus, Search, KeyRound, History } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, Modal } from '../../components/ui/Card';
import { Input, Pagination, Select } from '../../components/ui/FormControls';
import { ApiError, apiRequest, downloadFile } from '../../lib/api';

interface UserRow {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  code: string | null;
  status: string;
  department?: { id: string; name: string } | null;
  branch?: { id: string; name: string } | null;
  userRoles: Array<{ role: { code: string; name: string } }>;
}

const createUserSchema = z.object({
  firstName: z.string().min(1, 'Required'),
  lastName: z.string().min(1, 'Required'),
  email: z.string().email('Invalid email'),
  code: z.string().optional(),
  phone: z.string().optional(),
  roleCode: z.string().min(2),
  departmentId: z.string().optional(),
  branchId: z.string().optional(),
  password: z.string().min(8, 'Min 8 characters'),
});

type CreateUserValues = z.infer<typeof createUserSchema>;

export function AdminUsersPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([]);
  const [roles, setRoles] = useState<Array<{ code: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<UserRow | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{
    user: UserRow;
    records: Array<{ id: string; date: string; status: string; method: string; checkInTime: string | null }>;
  } | null>(null);

  const [importFile, setImportFile] = useState<File | null>(null);
  const [importJob, setImportJob] = useState<{
    id: string;
    status: string;
    result?: { totalRows: number; createdCount: number; skippedCount: number };
  } | null>(null);

  const loadUsers = useCallback(
    async (page = 1) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ page: String(page), pageSize: '15' });
        if (search) qs.set('search', search);
        if (statusFilter) qs.set('status', statusFilter);
        if (roleFilter) qs.set('roleCode', roleFilter);
        const res = await apiRequest<{
          users: UserRow[];
          pagination: { page: number; totalPages: number; total: number };
        }>(`/api/admin/users?${qs.toString()}`);
        setUsers(res.users);
        setPagination(res.pagination);
      } finally {
        setLoading(false);
      }
    },
    [search, statusFilter, roleFilter],
  );

  useEffect(() => {
    void loadUsers(1);
  }, [loadUsers]);

  useEffect(() => {
    Promise.all([
      apiRequest<{ departments: Array<{ id: string; name: string }>; branches: Array<{ id: string; name: string }> }>('/api/admin/structure'),
      apiRequest<{ roles: Array<{ code: string; name: string }> }>('/api/admin/roles'),
    ])
      .then(([st, rl]) => {
        setDepartments(st.departments);
        setBranches(st.branches);
        setRoles(rl.roles);
      })
      .catch(() => {});
  }, []);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CreateUserValues>({
    resolver: zodResolver(createUserSchema),
    defaultValues: { roleCode: 'EMPLOYEE', password: 'Password@123' },
  });

  const handleCreateUser = async (values: CreateUserValues) => {
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(values),
      });
      setCreateOpen(false);
      reset();
      setFeedback('User account created successfully.');
      void loadUsers(1);
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Failed to create user');
    }
  };

  const handleToggleStatus = async (user: UserRow) => {
    const nextStatus = user.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    await apiRequest(`/api/admin/users/${user.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    setFeedback(`Updated ${user.firstName} ${user.lastName} to ${nextStatus}.`);
    void loadUsers(pagination.page);
  };

  const handleInitiateRecovery = async (user: UserRow) => {
    const res = await apiRequest<{ message: string; recoveryToken: string }>(
      `/api/admin/users/${user.id}/initiate-recovery`,
      { method: 'POST' },
    );
    setFeedback(`Recovery initiated for ${user.email}. Token: ${res.recoveryToken}`);
  };

  const handleViewHistory = async (user: UserRow) => {
    const res = await apiRequest<{
      recentAttendance: Array<{
        id: string;
        date: string;
        status: string;
        method: string;
        checkInTime: string | null;
      }>;
    }>(`/api/admin/users/${user.id}`);
    setHistoryTarget({ user, records: res.recentAttendance });
  };

  const handleEditSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editTarget) return;
    const form = new FormData(e.currentTarget);
    await apiRequest(`/api/admin/users/${editTarget.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        firstName: form.get('firstName'),
        lastName: form.get('lastName'),
        code: form.get('code') || null,
        departmentId: form.get('departmentId') || null,
        branchId: form.get('branchId') || null,
        status: form.get('status'),
      }),
    });
    setEditTarget(null);
    setFeedback('User profile updated.');
    void loadUsers(pagination.page);
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) return;
    const form = new FormData();
    form.append('file', importFile);
    const res = await apiRequest<{ jobId: string; status: string }>('/api/admin/users/import', {
      method: 'POST',
      body: form,
    });
    setImportJob({ id: res.jobId, status: res.status });
    // Poll job completion briefly
    setTimeout(async () => {
      const statusRes = await apiRequest<{ job: typeof importJob }>(
        `/api/admin/users/import-jobs/${res.jobId}`,
      );
      setImportJob(statusRes.job);
      void loadUsers(1);
    }, 600);
  };

  return (
    <AdminLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">User Directory</h1>
            <p className="text-xs text-slate-500">
              Manage students, teachers, employees, and administrative roles
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void downloadFile('/api/admin/users/export?format=csv', 'users.csv')}
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void downloadFile('/api/admin/users/export?format=xlsx', 'users.xlsx')}
            >
              <Download className="h-3.5 w-3.5" /> Excel
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
              <Upload className="h-3.5 w-3.5" /> Bulk Import
            </Button>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" /> Add User
            </Button>
          </div>
        </div>

        {feedback && (
          <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-800 flex justify-between">
            <span>{feedback}</span>
            <button type="button" onClick={() => setFeedback('')} className="font-semibold">
              Dismiss
            </button>
          </div>
        )}

        <Card noPadding>
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="search"
                placeholder="Search by name, email, or ID code..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-md border border-slate-300 pl-8 pr-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="SUSPENDED">Suspended</option>
            </select>
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
            >
              <option value="">All Roles</option>
              {roles.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                      Loading directory...
                    </td>
                  </tr>
                ) : users.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                      No matching users found.
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">
                          {u.firstName} {u.lastName}
                        </p>
                        <p className="text-[11px] text-slate-500">{u.email}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600">{u.code ?? '-'}</td>
                      <td className="px-4 py-3 text-slate-700">
                        {u.userRoles.map((r) => r.role.name).join(', ')}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{u.department?.name ?? '-'}</td>
                      <td className="px-4 py-3">
                        <Badge value={u.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button variant="ghost" size="sm" onClick={() => void handleViewHistory(u)}>
                            <History className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setEditTarget(u)}>
                            Edit
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => void handleToggleStatus(u)}>
                            {u.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Initiate password recovery"
                            onClick={() => void handleInitiateRecovery(u)}
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <Pagination
            page={pagination.page}
            totalPages={pagination.totalPages}
            total={pagination.total}
            onPageChange={(p) => void loadUsers(p)}
          />
        </Card>
      </div>

      {/* Add User Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Add Organization User">
        <form onSubmit={handleSubmit(handleCreateUser)} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <Input label="First Name" error={errors.firstName?.message} {...register('firstName')} />
            <Input label="Last Name" error={errors.lastName?.message} {...register('lastName')} />
          </div>
          <Input label="Email" type="email" error={errors.email?.message} {...register('email')} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Employee / Student ID" {...register('code')} />
            <Input label="Phone" {...register('phone')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Select label="Role" {...register('roleCode')}>
              {roles.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </Select>
            <Select label="Department" {...register('departmentId')}>
              <option value="">None</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </div>
          <Input
            label="Initial Password"
            type="password"
            error={errors.password?.message}
            {...register('password')}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Create User
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit User Modal */}
      <Modal open={Boolean(editTarget)} onClose={() => setEditTarget(null)} title="Edit User Profile">
        {editTarget && (
          <form onSubmit={handleEditSubmit} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <Input label="First Name" name="firstName" defaultValue={editTarget.firstName} required />
              <Input label="Last Name" name="lastName" defaultValue={editTarget.lastName} required />
            </div>
            <Input label="ID Code" name="code" defaultValue={editTarget.code ?? ''} />
            <div className="grid grid-cols-2 gap-3">
              <Select label="Department" name="departmentId" defaultValue={editTarget.department?.id ?? ''}>
                <option value="">None</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
              <Select label="Branch" name="branchId" defaultValue={editTarget.branch?.id ?? ''}>
                <option value="">None</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </div>
            <Select label="Account Status" name="status" defaultValue={editTarget.status}>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="SUSPENDED">Suspended</option>
            </Select>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" type="button" onClick={() => setEditTarget(null)}>
                Cancel
              </Button>
              <Button type="submit">Save Changes</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Bulk Import Modal */}
      <Modal open={importOpen} onClose={() => setImportOpen(false)} title="Bulk Import Users (CSV / Excel)">
        <form onSubmit={handleBulkImport} className="space-y-4">
          <p className="text-xs text-slate-600">
            Upload a <code className="font-mono">.csv</code> or <code className="font-mono">.xlsx</code> file
            with columns: <code className="font-mono">firstName, lastName, email, roleCode, code, departmentCode</code>.
          </p>
          <input
            type="file"
            accept=".csv,.xlsx"
            onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
            className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium"
          />
          {importJob && (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
              <p>
                Job Status: <strong className="text-slate-900">{importJob.status}</strong>
              </p>
              {importJob.result && (
                <p>
                  Created: <strong>{importJob.result.createdCount}</strong> /{' '}
                  {importJob.result.totalRows} (Skipped: {importJob.result.skippedCount})
                </p>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" type="button" onClick={() => setImportOpen(false)}>
              Close
            </Button>
            <Button type="submit" disabled={!importFile}>
              Start Background Import
            </Button>
          </div>
        </form>
      </Modal>

      {/* User Attendance History Modal */}
      <Modal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title={
          historyTarget
            ? `Attendance History — ${historyTarget.user.firstName} ${historyTarget.user.lastName}`
            : ''
        }
        maxWidth="max-w-2xl"
      >
        {historyTarget && (
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Method</th>
                  <th className="px-3 py-2">Check-In</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {historyTarget.records.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                      No attendance records found.
                    </td>
                  </tr>
                ) : (
                  historyTarget.records.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 tabular-nums">{r.date}</td>
                      <td className="px-3 py-2">
                        <Badge value={r.status} />
                      </td>
                      <td className="px-3 py-2">{r.method}</td>
                      <td className="px-3 py-2 font-mono">
                        {r.checkInTime ? new Date(r.checkInTime).toLocaleTimeString() : '-'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </AdminLayout>
  );
}
