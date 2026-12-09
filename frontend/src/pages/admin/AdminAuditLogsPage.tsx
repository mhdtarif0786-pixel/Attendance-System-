import { useCallback, useEffect, useState } from 'react';
import { Megaphone } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Input, Pagination } from '../../components/ui/FormControls';
import { apiRequest } from '../../lib/api';

interface AuditRow {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  reason: string | null;
  ipAddress: string | null;
  createdAt: string;
  actor?: { firstName: string; lastName: string; email: string } | null;
}

export function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [announcementSent, setAnnouncementSent] = useState('');

  const loadLogs = useCallback(async (page = 1) => {
    const res = await apiRequest<{
      logs: AuditRow[];
      pagination: { page: number; totalPages: number; total: number };
    }>(`/api/admin/audit-logs?page=${page}&pageSize=20`);
    setLogs(res.logs);
    setPagination(res.pagination);
  }, []);

  useEffect(() => {
    void loadLogs(1);
  }, [loadLogs]);

  const sendAnnouncement = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const res = await apiRequest<{ sentCount: number }>('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify({
        title: form.get('title'),
        message: form.get('message'),
        sendEmail: form.get('sendEmail') === 'on',
      }),
    });
    e.currentTarget.reset();
    setAnnouncementSent(`Announcement delivered to ${res.sentCount} active member(s).`);
    void loadLogs(1);
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Audit Trail &amp; Announcements</h1>
          <p className="text-xs text-slate-500">
            Immutable security and attendance modification history
          </p>
        </div>

        {announcementSent && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
            {announcementSent}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card title="Broadcast Announcement">
            <form onSubmit={sendAnnouncement} className="space-y-3">
              <Input label="Title" name="title" placeholder="Schedule Notice" required />
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Message</label>
                <textarea
                  name="message"
                  rows={4}
                  required
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  placeholder="Write an announcement for all active members..."
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" name="sendEmail" /> Also dispatch email notification
              </label>
              <Button type="submit" className="w-full">
                <Megaphone className="h-3.5 w-3.5" /> Broadcast
              </Button>
            </form>
          </Card>

          <Card title="Audit Log History" className="lg:col-span-2" noPadding>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Resource</th>
                    <th className="px-4 py-3">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                        {new Date(l.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        {l.actor ? `${l.actor.firstName} ${l.actor.lastName}` : 'System'}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-medium text-slate-800">{l.action}</td>
                      <td className="px-4 py-2.5 text-slate-600">{l.resourceType}</td>
                      <td className="px-4 py-2.5 text-slate-600">{l.reason ?? '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={pagination.page}
              totalPages={pagination.totalPages}
              total={pagination.total}
              onPageChange={(p) => void loadLogs(p)}
            />
          </Card>
        </div>
      </div>
    </AdminLayout>
  );
}
