import { useCallback, useEffect, useState } from 'react';
import { Check, X, Trash2 } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Input, Select } from '../../components/ui/FormControls';
import { apiRequest } from '../../lib/api';

interface CorrectionItem {
  id: string;
  targetDate: string;
  requestedStatus: string;
  reason: string;
  status: string;
  user: { firstName: string; lastName: string; code: string | null };
}

interface LeaveItem {
  id: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
  status: string;
  user: { firstName: string; lastName: string; code: string | null };
}

interface HolidayItem {
  id: string;
  name: string;
  date: string;
  type: string;
  description: string | null;
}

export function AdminApprovalsPage() {
  const [tab, setTab] = useState<'corrections' | 'leaves' | 'holidays'>('corrections');
  const [corrections, setCorrections] = useState<CorrectionItem[]>([]);
  const [leaves, setLeaves] = useState<LeaveItem[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [feedback, setFeedback] = useState('');

  const loadAll = useCallback(async () => {
    const [cRes, lRes, hRes] = await Promise.all([
      apiRequest<{ corrections: CorrectionItem[] }>('/api/admin/corrections'),
      apiRequest<{ leaves: LeaveItem[] }>('/api/admin/leaves'),
      apiRequest<{ holidays: HolidayItem[] }>('/api/admin/holidays'),
    ]);
    setCorrections(cRes.corrections);
    setLeaves(lRes.leaves);
    setHolidays(hRes.holidays);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const reviewCorrection = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    await apiRequest(`/api/admin/corrections/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    setFeedback(`Correction request ${decision.toLowerCase()}.`);
    void loadAll();
  };

  const reviewLeave = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    await apiRequest(`/api/admin/leaves/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    setFeedback(`Leave request ${decision.toLowerCase()}.`);
    void loadAll();
  };

  const addHoliday = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await apiRequest('/api/admin/holidays', {
      method: 'POST',
      body: JSON.stringify({
        name: form.get('name'),
        date: form.get('date'),
        type: form.get('type'),
        description: form.get('description') || undefined,
      }),
    });
    e.currentTarget.reset();
    setFeedback('Holiday added to organization calendar.');
    void loadAll();
  };

  const deleteHoliday = async (id: string) => {
    await apiRequest(`/api/admin/holidays/${id}`, { method: 'DELETE' });
    void loadAll();
  };

  return (
    <AdminLayout>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Approvals &amp; Leave Calendar</h1>
          <p className="text-xs text-slate-500">
            Review attendance correction requests, leave applications, and institutional holidays
          </p>
        </div>

        {feedback && (
          <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-800 flex justify-between">
            <span>{feedback}</span>
            <button type="button" onClick={() => setFeedback('')} className="font-semibold">
              Dismiss
            </button>
          </div>
        )}

        <div className="flex gap-1 border-b border-slate-200 text-xs font-medium">
          {[
            { id: 'corrections', label: `Corrections (${corrections.filter((c) => c.status === 'PENDING').length})` },
            { id: 'leaves', label: `Leave Requests (${leaves.filter((l) => l.status === 'PENDING').length})` },
            { id: 'holidays', label: `Holidays (${holidays.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`border-b-2 px-4 py-2.5 ${
                tab === t.id
                  ? 'border-blue-700 text-blue-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'corrections' && (
          <Card noPadding>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Target Date</th>
                    <th className="px-4 py-3">Requested</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {corrections.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        No attendance correction requests found.
                      </td>
                    </tr>
                  ) : (
                    corrections.map((c) => (
                      <tr key={c.id}>
                        <td className="px-4 py-3 font-medium">
                          {c.user.firstName} {c.user.lastName}
                        </td>
                        <td className="px-4 py-3 tabular-nums">{c.targetDate}</td>
                        <td className="px-4 py-3">
                          <Badge value={c.requestedStatus} />
                        </td>
                        <td className="px-4 py-3 text-slate-600 max-w-xs">{c.reason}</td>
                        <td className="px-4 py-3">
                          <Badge value={c.status} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          {c.status === 'PENDING' && (
                            <div className="inline-flex gap-1.5">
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
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {tab === 'leaves' && (
          <Card noPadding>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Dates</th>
                    <th className="px-4 py-3">Days</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leaves.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                        No leave requests found.
                      </td>
                    </tr>
                  ) : (
                    leaves.map((l) => (
                      <tr key={l.id}>
                        <td className="px-4 py-3 font-medium">
                          {l.user.firstName} {l.user.lastName}
                        </td>
                        <td className="px-4 py-3">{l.leaveType}</td>
                        <td className="px-4 py-3 tabular-nums">
                          {l.startDate} &rarr; {l.endDate}
                        </td>
                        <td className="px-4 py-3 tabular-nums">{l.totalDays}</td>
                        <td className="px-4 py-3 text-slate-600 max-w-xs">{l.reason}</td>
                        <td className="px-4 py-3">
                          <Badge value={l.status} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          {l.status === 'PENDING' && (
                            <div className="inline-flex gap-1.5">
                              <Button size="sm" onClick={() => void reviewLeave(l.id, 'APPROVED')}>
                                <Check className="h-3.5 w-3.5" /> Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => void reviewLeave(l.id, 'REJECTED')}
                              >
                                <X className="h-3.5 w-3.5" /> Reject
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {tab === 'holidays' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <Card title="Add Holiday">
              <form onSubmit={addHoliday} className="space-y-3">
                <Input label="Holiday Name" name="name" required />
                <Input label="Date" name="date" type="date" required />
                <Select label="Type" name="type" defaultValue="PUBLIC">
                  <option value="PUBLIC">Public</option>
                  <option value="INSTITUTIONAL">Institutional</option>
                  <option value="OPTIONAL">Optional</option>
                </Select>
                <Input label="Description" name="description" />
                <Button type="submit" className="w-full">
                  Add to Calendar
                </Button>
              </form>
            </Card>
            <Card title="Scheduled Holidays" className="lg:col-span-2" noPadding>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {holidays.map((h) => (
                    <tr key={h.id}>
                      <td className="px-4 py-3 font-mono">{h.date}</td>
                      <td className="px-4 py-3 font-medium">{h.name}</td>
                      <td className="px-4 py-3">{h.type}</td>
                      <td className="px-4 py-3 text-right">
                        <Button variant="ghost" size="sm" onClick={() => void deleteHoliday(h.id)}>
                          <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
