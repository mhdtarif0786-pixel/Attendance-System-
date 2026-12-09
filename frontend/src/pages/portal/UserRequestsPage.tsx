import { useCallback, useEffect, useState } from 'react';
import { UserLayout } from '../../layouts/UserLayout';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Input, Select } from '../../components/ui/FormControls';
import { ApiError, apiRequest } from '../../lib/api';

export function UserRequestsPage() {
  const [corrections, setCorrections] = useState<
    Array<{ id: string; targetDate: string; requestedStatus: string; reason: string; status: string }>
  >([]);
  const [leaves, setLeaves] = useState<
    Array<{ id: string; leaveType: string; startDate: string; endDate: string; totalDays: number; status: string }>
  >([]);
  const [feedback, setFeedback] = useState('');

  const loadAll = useCallback(async () => {
    const [cRes, lRes] = await Promise.all([
      apiRequest<{ corrections: typeof corrections }>('/api/portal/corrections'),
      apiRequest<{ leaves: typeof leaves }>('/api/portal/leaves'),
    ]);
    setCorrections(cRes.corrections);
    setLeaves(lRes.leaves);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const submitCorrection = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await apiRequest('/api/portal/corrections', {
        method: 'POST',
        body: JSON.stringify({
          targetDate: form.get('targetDate'),
          requestedStatus: form.get('requestedStatus'),
          reason: form.get('reason'),
        }),
      });
      e.currentTarget.reset();
      setFeedback('Attendance correction request submitted for review.');
      void loadAll();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Submission failed');
    }
  };

  const submitLeave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await apiRequest('/api/portal/leaves', {
        method: 'POST',
        body: JSON.stringify({
          leaveType: form.get('leaveType'),
          startDate: form.get('startDate'),
          endDate: form.get('endDate'),
          reason: form.get('reason'),
        }),
      });
      e.currentTarget.reset();
      setFeedback('Leave application submitted.');
      void loadAll();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Leave request failed');
    }
  };

  const cancelLeave = async (id: string) => {
    try {
      await apiRequest(`/api/portal/leaves/${id}/cancel`, { method: 'POST' });
      setFeedback('Leave request cancelled.');
      void loadAll();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Unable to cancel leave');
    }
  };

  return (
    <UserLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Leaves &amp; Attendance Corrections</h1>
          <p className="text-xs text-slate-500">
            Submit leave applications or request verified attendance adjustments from your manager/admin
          </p>
        </div>

        {feedback && (
          <div className="rounded-md border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs text-teal-800">
            {feedback}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card title="Apply for Leave">
            <form onSubmit={submitLeave} className="space-y-3">
              <Select label="Leave Type" name="leaveType" defaultValue="CASUAL">
                <option value="CASUAL">Casual Leave</option>
                <option value="SICK">Sick Leave</option>
                <option value="ANNUAL">Annual Leave</option>
                <option value="ACADEMIC">Academic Leave</option>
                <option value="UNPAID">Unpaid Leave</option>
              </Select>
              <div className="grid grid-cols-2 gap-3">
                <Input label="Start Date" name="startDate" type="date" required />
                <Input label="End Date" name="endDate" type="date" required />
              </div>
              <Input label="Reason" name="reason" minLength={5} required />
              <Button type="submit" className="w-full">
                Submit Leave Application
              </Button>
            </form>
          </Card>

          <Card title="Request Attendance Correction">
            <form onSubmit={submitCorrection} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Input label="Target Date" name="targetDate" type="date" required />
                <Select label="Requested Status" name="requestedStatus" defaultValue="PRESENT">
                  <option value="PRESENT">Present</option>
                  <option value="HALF_DAY">Half Day</option>
                  <option value="EXCUSED">Excused</option>
                </Select>
              </div>
              <Input
                label="Explanation / Proof Note"
                name="reason"
                placeholder="e.g. Attended client site meeting"
                minLength={5}
                required
              />
              <Button type="submit" variant="secondary" className="w-full">
                Submit Correction Request
              </Button>
            </form>
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card title="My Leave History" noPadding>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Dates</th>
                  <th className="px-4 py-2.5">Days</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leaves.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                      No leave requests submitted.
                    </td>
                  </tr>
                ) : (
                  leaves.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 font-medium">{l.leaveType}</td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {l.startDate} &rarr; {l.endDate}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">{l.totalDays}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <Badge value={l.status} />
                          {l.status === 'PENDING' && (
                            <button
                              type="button"
                              onClick={() => void cancelLeave(l.id)}
                              className="text-[11px] font-medium text-rose-700 hover:underline"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>

          <Card title="My Correction Requests" noPadding>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Requested</th>
                  <th className="px-4 py-2.5">Reason</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {corrections.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                      No correction requests submitted.
                    </td>
                  </tr>
                ) : (
                  corrections.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2.5 tabular-nums font-medium">{c.targetDate}</td>
                      <td className="px-4 py-2.5">{c.requestedStatus}</td>
                      <td className="px-4 py-2.5 text-slate-600">{c.reason}</td>
                      <td className="px-4 py-2.5">
                        <Badge value={c.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>
        </div>
      </div>
    </UserLayout>
  );
}
