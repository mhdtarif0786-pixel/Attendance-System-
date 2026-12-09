import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Input, Select } from '../../components/ui/FormControls';
import { ApiError, apiRequest } from '../../lib/api';

interface InvitationItem {
  id: string;
  email: string;
  status: string;
  expiresAt: string;
  role: { code: string; name: string };
}

interface RoleItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isAdminPortalRole: boolean;
  _count: { userRoles: number };
  rolePermissions: Array<{ permission: { code: string } }>;
}

export function AdminInvitationsPage() {
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [lastInviteLink, setLastInviteLink] = useState('');
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    const [invRes, roleRes] = await Promise.all([
      apiRequest<{ invitations: InvitationItem[] }>('/api/admin/invitations'),
      apiRequest<{ roles: RoleItem[] }>('/api/admin/roles'),
    ]);
    setInvitations(invRes.invitations);
    setRoles(roleRes.roles);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleInvite = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    setLastInviteLink('');
    const form = new FormData(e.currentTarget);
    try {
      const res = await apiRequest<{ inviteUrl: string }>('/api/admin/invitations', {
        method: 'POST',
        body: JSON.stringify({
          email: form.get('email'),
          roleCode: form.get('roleCode'),
        }),
      });
      setLastInviteLink(`${window.location.origin}${res.inviteUrl}`);
      e.currentTarget.reset();
      void loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Invitation failed');
    }
  };

  const revokeInvite = async (id: string) => {
    await apiRequest(`/api/admin/invitations/${id}/revoke`, { method: 'POST' });
    void loadData();
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Roles &amp; Invitations</h1>
          <p className="text-xs text-slate-500">
            Invite administrators, principals, HR managers, teachers, and inspect RBAC permissions
          </p>
        </div>

        {error && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
            {error}
          </div>
        )}
        {lastInviteLink && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
            Invitation created! Shareable onboarding link:{' '}
            <code className="font-mono font-semibold select-all">{lastInviteLink}</code>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card title="Send Role Invitation">
            <form onSubmit={handleInvite} className="space-y-3.5">
              <Input label="Invitee Email" name="email" type="email" required />
              <Select label="Assign Role" name="roleCode" defaultValue="ORG_ADMIN">
                {roles.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.name}
                  </option>
                ))}
              </Select>
              <Button type="submit" className="w-full">
                Create &amp; Send Invitation
              </Button>
            </form>
          </Card>

          <Card title="Sent Invitations" className="lg:col-span-2" noPadding>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invitations.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                      No invitations sent yet.
                    </td>
                  </tr>
                ) : (
                  invitations.map((inv) => (
                    <tr key={inv.id}>
                      <td className="px-4 py-3 font-medium">{inv.email}</td>
                      <td className="px-4 py-3">{inv.role.name}</td>
                      <td className="px-4 py-3">
                        <Badge value={inv.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        {inv.status === 'PENDING' && (
                          <Button variant="ghost" size="sm" onClick={() => void revokeInvite(inv.id)}>
                            Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>
        </div>

        <Card title="RBAC Role &amp; Permission Matrix" noPadding>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Admin Portal</th>
                  <th className="px-4 py-3">Assigned Users</th>
                  <th className="px-4 py-3">Permissions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {roles.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{r.name}</p>
                      <p className="font-mono text-[11px] text-slate-400">{r.code}</p>
                    </td>
                    <td className="px-4 py-3">{r.isAdminPortalRole ? 'Yes' : 'No'}</td>
                    <td className="px-4 py-3 tabular-nums">{r._count.userRoles}</td>
                    <td className="px-4 py-3 text-[11px] text-slate-600 max-w-xl">
                      {r.rolePermissions.map((rp) => rp.permission.code).join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </AdminLayout>
  );
}
