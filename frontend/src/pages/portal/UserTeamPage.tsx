import { useCallback, useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { UserLayout } from '../../layouts/UserLayout';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { apiRequest } from '../../lib/api';

interface TeamData {
  members: Array<{
    id: string;
    firstName: string;
    lastName: string;
    code: string | null;
    department?: { name: string } | null;
    attendanceRecords: Array<{ status: string; checkInTime: string | null }>;
  }>;
  pendingCorrections: Array<{
    id: string;
    targetDate: string;
    requestedStatus: string;
    reason: string;
    user: { firstName: string; lastName: string };
  }>;
  pendingLeaves: Array<{
    id: string;
    leaveType: string;
    startDate: string;
    endDate: string;
    reason: string;
    user: { firstName: string; lastName: string };
  }>;
}

export function UserTeamPage() {
  const [data, setData] = useState<TeamData | null>(null);
  const [feedback, setFeedback] = useState('');

  const loadTeam = useCallback(async () => {
    const res = await apiRequest<TeamData>('/api/portal/team');
    setData(res);
  }, []);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  const reviewCorrection = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    await apiRequest(`/api/portal/team/corrections/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    setFeedback(`Correction ${decision.toLowerCase()}.`);
    void loadTeam();
  };

  const reviewLeave = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    await apiRequest(`/api/portal/team/leaves/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    setFeedback(`Leave request ${decision.toLowerCase()}.`);
    void loadTeam();
  };

  return (
    <UserLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Team Attendance &amp; Approvals</h1>
          <p className="text-xs text-slate-500">
            Monitor assigned department members and review team requests
          </p>
        </div>

        {feedback && (
          <div className="rounded-md border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs text-teal-800">
            {feedback}
          </div>
        )}

        <Card title="Team Today" noPadding>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Member</th>
                <th className="px-4 py-2.5">Code</th>
                <th className="px-4 py-2.5">Department</th>
                <th className="px-4 py-2.5">Today Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data?.members.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-2.5 font-medium">
                    {m.firstName} {m.lastName}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{m.code ?? '-'}</td>
                  <td className="px-4 py-2.5 text-slate-600">{m.department?.name ?? '-'}</td>
                  <td className="px-4 py-2.5">
                    {m.attendanceRecords[0] ? (
                      <Badge value={m.attendanceRecords[0].status} />
                    ) : (
                      <Badge value="ABSENT" label="Not Checked In" />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card title="Pending Team Leave Requests">
            <div className="space-y-3 text-xs">
              {data?.pendingLeaves.length === 0 ? (
                <p className="text-slate-400">No pending team leave requests.</p>
              ) : (
                data?.pendingLeaves.map((l) => (
                  <div key={l.id} className="rounded border border-slate-200 p-3 space-y-2">
                    <div className="flex justify-between font-medium">
                      <span>
                        {l.user.firstName} {l.user.lastName}
                      </span>
                      <span className="tabular-nums text-slate-500">
                        {l.startDate} &rarr; {l.endDate}
                      </span>
                    </div>
                    <p className="text-slate-600">{l.reason}</p>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => void reviewLeave(l.id, 'APPROVED')}>
                        <Check className="h-3.5 w-3.5" /> Approve
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => void reviewLeave(l.id, 'REJECTED')}>
                        <X className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card title="Pending Team Corrections">
            <div className="space-y-3 text-xs">
              {data?.pendingCorrections.length === 0 ? (
                <p className="text-slate-400">No pending team correction requests.</p>
              ) : (
                data?.pendingCorrections.map((c) => (
                  <div key={c.id} className="rounded border border-slate-200 p-3 space-y-2">
                    <div className="flex justify-between font-medium">
                      <span>
                        {c.user.firstName} {c.user.lastName}
                      </span>
                      <span className="tabular-nums text-slate-500">{c.targetDate}</span>
                    </div>
                    <p className="text-slate-600">{c.reason}</p>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => void reviewCorrection(c.id, 'APPROVED')}>
                        <Check className="h-3.5 w-3.5" /> Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => void reviewCorrection(c.id, 'REJECTED')}
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    </UserLayout>
  );
}
