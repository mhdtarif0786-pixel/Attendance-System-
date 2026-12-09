import { useCallback, useEffect, useState } from 'react';
import { UserLayout } from '../../layouts/UserLayout';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { Pagination } from '../../components/ui/FormControls';
import { apiRequest } from '../../lib/api';

interface HistoryItem {
  id: string;
  date: string;
  status: string;
  method: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  workDurationMinutes: number | null;
  lateMinutes: number;
  session?: { title: string; subject?: { name: string } | null } | null;
}

export function UserHistoryPage() {
  const [records, setRecords] = useState<HistoryItem[]>([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [status, setStatus] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const loadHistory = useCallback(
    async (page = 1) => {
      const qs = new URLSearchParams({ page: String(page), pageSize: '15' });
      if (status) qs.set('status', status);
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      const res = await apiRequest<{
        records: HistoryItem[];
        pagination: { page: number; totalPages: number; total: number };
      }>(`/api/portal/attendance/history?${qs.toString()}`);
      setRecords(res.records);
      setPagination(res.pagination);
    },
    [status, startDate, endDate],
  );

  useEffect(() => {
    void loadHistory(1);
  }, [loadHistory]);

  return (
    <UserLayout>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">My Attendance History</h1>
          <p className="text-xs text-slate-500">
            View your complete check-in, check-out, and working-hour history
          </p>
        </div>

        <Card noPadding>
          <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4 text-xs">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5"
            />
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-1.5"
            >
              <option value="">All Statuses</option>
              <option value="PRESENT">Present</option>
              <option value="LATE">Late</option>
              <option value="HALF_DAY">Half Day</option>
              <option value="ABSENT">Absent</option>
              <option value="ON_LEAVE">On Leave</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Session / Subject</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Check-In</th>
                  <th className="px-4 py-3">Check-Out</th>
                  <th className="px-4 py-3">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                      No attendance records found.
                    </td>
                  </tr>
                ) : (
                  records.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5 tabular-nums font-medium">{r.date}</td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {r.session?.subject?.name ?? r.session?.title ?? 'Daily Attendance'}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge value={r.status} />
                      </td>
                      <td className="px-4 py-2.5">{r.method}</td>
                      <td className="px-4 py-2.5 font-mono">
                        {r.checkInTime ? new Date(r.checkInTime).toLocaleTimeString() : '-'}
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        {r.checkOutTime ? new Date(r.checkOutTime).toLocaleTimeString() : '-'}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {r.workDurationMinutes != null ? `${r.workDurationMinutes} min` : '-'}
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
            onPageChange={(p) => void loadHistory(p)}
          />
        </Card>
      </div>
    </UserLayout>
  );
}
