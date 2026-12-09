import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  MapPin,
  QrCode,
  AlertTriangle,
  Bell,
  LogIn,
  LogOut,
} from 'lucide-react';
import { UserLayout } from '../../layouts/UserLayout';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ApiError, apiRequest } from '../../lib/api';

interface PortalDashboardData {
  today: string;
  organization: { name: string; type: string; timezone: string };
  allowedMethods: { manual: boolean; qr: boolean; gps: boolean };
  policy: { workStartTime: string; workEndTime: string; minAttendancePercent: number };
  profile: {
    firstName: string;
    lastName: string;
    email: string;
    code: string | null;
    roles: string[];
    department?: { name: string } | null;
    employeeProfile?: { jobTitle?: string | null; shift?: { name: string; startTime: string; endTime: string } | null } | null;
  };
  todayStatus: {
    id: string;
    sessionId?: string | null;
    status: string;
    checkInTime: string | null;
    checkOutTime: string | null;
    workDurationMinutes: number | null;
    lateMinutes: number;
    method: string;
  } | null;
  monthlyStats: {
    percentage: number;
    presentDays: number;
    countedDays: number;
    totalHours: number;
    shortageWarning: boolean;
    minAttendancePercent: number;
  };
  calendar: Array<{ date: string; status: string }>;
  holidays: Array<{ date: string; name: string }>;
  recentHistory: Array<{
    id: string;
    date: string;
    status: string;
    method: string;
    checkInTime: string | null;
    checkOutTime: string | null;
    workDurationMinutes: number | null;
  }>;
  leaveBalances: Array<{ leaveType: string; totalDays: number; usedDays: number }>;
  pendingRequests: {
    corrections: Array<{ id: string; targetDate: string; requestedStatus: string }>;
    leaves: Array<{ id: string; leaveType: string; startDate: string; endDate: string }>;
  };
  notifications: Array<{ id: string; title: string; message: string; isRead: boolean; createdAt: string }>;
  openSessions: Array<{ id: string; title: string; sessionType: string; qrEnabled: boolean; gpsEnabled: boolean }>;
}

export function UserDashboardPage() {
  const [data, setData] = useState<PortalDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [qrToken, setQrToken] = useState('');

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiRequest<PortalDashboardData>('/api/portal/dashboard');
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleManualCheckIn = async () => {
    setActionBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/portal/attendance/check-in', {
        method: 'POST',
        body: JSON.stringify({ method: 'MANUAL' }),
      });
      setFeedback({ type: 'ok', text: 'Checked in successfully.' });
      await loadDashboard();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Check-in failed',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleQrCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrToken.trim()) return;
    setActionBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/portal/attendance/check-in', {
        method: 'POST',
        body: JSON.stringify({ method: 'QR', qrToken: qrToken.trim() }),
      });
      setQrToken('');
      setFeedback({ type: 'ok', text: 'QR attendance verified and recorded.' });
      await loadDashboard();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'QR verification failed',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleGpsCheckIn = async () => {
    if (!navigator.geolocation) {
      setFeedback({ type: 'err', text: 'Geolocation is not supported by your browser.' });
      return;
    }
    setActionBusy(true);
    setFeedback(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await apiRequest('/api/portal/attendance/check-in', {
            method: 'POST',
            body: JSON.stringify({
              method: 'GPS',
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            }),
          });
          setFeedback({ type: 'ok', text: 'Location verified inside geofence. Checked in!' });
          await loadDashboard();
        } catch (err) {
          setFeedback({
            type: 'err',
            text: err instanceof ApiError ? err.message : 'GPS check-in rejected',
          });
        } finally {
          setActionBusy(false);
        }
      },
      (geoErr) => {
        setActionBusy(false);
        setFeedback({ type: 'err', text: `Location permission error: ${geoErr.message}` });
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const handleCheckOut = async () => {
    setActionBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/api/portal/attendance/check-out', {
        method: 'POST',
        body: JSON.stringify({ sessionId: data?.todayStatus?.sessionId ?? undefined }),
      });
      setFeedback({ type: 'ok', text: 'Checked out successfully. Working duration recorded.' });
      await loadDashboard();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Check-out failed',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const markNotificationRead = async (id: string) => {
    await apiRequest(`/api/portal/notifications/${id}/read`, { method: 'POST' });
    void loadDashboard();
  };

  if (loading || !data) {
    return (
      <UserLayout>
        <div className="space-y-4">
          <div className="h-32 animate-pulse rounded-lg border border-slate-200 bg-white" />
          <div className="h-64 animate-pulse rounded-lg border border-slate-200 bg-white" />
        </div>
      </UserLayout>
    );
  }

  const todayRec = data.todayStatus;
  const checkedIn = Boolean(todayRec?.checkInTime);
  const checkedOut = Boolean(todayRec?.checkOutTime);

  // Build simple month calendar grid for current month
  const [yr, mo] = data.today.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  const statusByDate = new Map(data.calendar.map((c) => [c.date, c.status]));
  const holidayByDate = new Map(data.holidays.map((h) => [h.date, h.name]));

  return (
    <UserLayout>
      <div className="space-y-6">
        {/* Welcome + Today Action Banner */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-teal-700">
                {data.today} &bull; {data.profile.roles.join(', ')}
              </p>
              <h1 className="mt-1 text-xl font-semibold text-slate-900">
                Welcome back, {data.profile.firstName} {data.profile.lastName}
              </h1>
              <p className="mt-0.5 text-xs text-slate-500">
                {data.profile.code ? `ID: ${data.profile.code} • ` : ''}
                {data.profile.department?.name ?? data.organization.name} &bull; Schedule:{' '}
                {data.policy.workStartTime} – {data.policy.workEndTime}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {!checkedIn && data.allowedMethods.manual && (
                <Button
                  onClick={() => void handleManualCheckIn()}
                  loading={actionBusy}
                  className="bg-teal-700 border-teal-700 hover:bg-teal-800"
                >
                  <LogIn className="h-4 w-4" /> Check In Now
                </Button>
              )}
              {!checkedIn && data.allowedMethods.gps && (
                <Button variant="secondary" onClick={() => void handleGpsCheckIn()} loading={actionBusy}>
                  <MapPin className="h-4 w-4 text-teal-700" /> GPS Check-In
                </Button>
              )}
              {checkedIn && !checkedOut && (
                <Button variant="danger" onClick={() => void handleCheckOut()} loading={actionBusy}>
                  <LogOut className="h-4 w-4" /> Check Out
                </Button>
              )}
              {checkedOut && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" /> Completed for Today
                </span>
              )}
            </div>
          </div>

          {feedback && (
            <div
              role="status"
              className={`mt-4 rounded-md border px-3.5 py-2 text-xs ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Today Summary Metrics */}
          <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-100 pt-4 text-xs">
            <div>
              <p className="text-slate-500">Today&apos;s Status</p>
              <div className="mt-1">
                {todayRec ? <Badge value={todayRec.status} /> : <span className="font-medium text-slate-600">Not Checked In</span>}
              </div>
            </div>
            <div>
              <p className="text-slate-500">Check-In Time</p>
              <p className="mt-1 font-mono font-medium text-slate-900">
                {todayRec?.checkInTime ? new Date(todayRec.checkInTime).toLocaleTimeString() : '--:--'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Check-Out Time</p>
              <p className="mt-1 font-mono font-medium text-slate-900">
                {todayRec?.checkOutTime ? new Date(todayRec.checkOutTime).toLocaleTimeString() : '--:--'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Monthly Attendance</p>
              <p className="mt-1 text-base font-semibold tabular-nums text-slate-900">
                {data.monthlyStats.percentage}%{' '}
                <span className="text-xs font-normal text-slate-500">
                  ({data.monthlyStats.totalHours} hrs)
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* Shortage Warning for Students / Low Attendance */}
        {data.monthlyStats.shortageWarning && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
            <div>
              <p className="font-semibold">Attendance Shortage Warning</p>
              <p className="mt-0.5">
                Your current monthly attendance ({data.monthlyStats.percentage}%) is below the
                required {data.monthlyStats.minAttendancePercent}% threshold.
              </p>
            </div>
          </div>
        )}

        {/* QR Token Check-In Panel */}
        {data.allowedMethods.qr && (
          <Card
            title="QR Session Check-In"
            subtitle="Scan or paste the rotating QR token displayed by your administrator or teacher"
          >
            <form onSubmit={handleQrCheckIn} className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <QrCode className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={qrToken}
                  onChange={(e) => setQrToken(e.target.value)}
                  placeholder="Paste rotating QR token..."
                  className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-2 text-xs font-mono focus:border-teal-600 focus:outline-none"
                />
              </div>
              <Button type="submit" loading={actionBusy}>
                Verify &amp; Mark Attendance
              </Button>
            </form>
          </Card>
        )}

        {/* Calendar + Leave Balances + Notifications */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card title="Monthly Attendance Calendar" subtitle={`${yr}-${String(mo).padStart(2, '0')}`} className="lg:col-span-2">
            <div className="grid grid-cols-7 gap-1.5 text-center text-xs">
              {Array.from({ length: daysInMonth }, (_, idx) => {
                const day = idx + 1;
                const dStr = `${yr}-${String(mo).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const st = statusByDate.get(dStr);
                const holiday = holidayByDate.get(dStr);
                let cellStyle = 'border-slate-200 bg-slate-50 text-slate-600';
                if (st === 'PRESENT') cellStyle = 'border-emerald-200 bg-emerald-50 text-emerald-800 font-semibold';
                else if (st === 'LATE' || st === 'HALF_DAY') cellStyle = 'border-amber-200 bg-amber-50 text-amber-800 font-semibold';
                else if (st === 'ABSENT') cellStyle = 'border-rose-200 bg-rose-50 text-rose-800 font-semibold';
                else if (st === 'ON_LEAVE' || holiday) cellStyle = 'border-sky-200 bg-sky-50 text-sky-800';

                return (
                  <div
                    key={dStr}
                    title={holiday ? `Holiday: ${holiday}` : st ?? 'No record'}
                    className={`rounded border p-2 tabular-nums ${cellStyle}`}
                  >
                    <div>{day}</div>
                    <div className="text-[9px] truncate mt-0.5">{holiday ? 'HOLIDAY' : st ?? '-'}</div>
                  </div>
                );
              })}
            </div>
          </Card>

          <div className="space-y-5">
            <Card title="Leave Balances">
              <div className="space-y-2.5 text-xs">
                {data.leaveBalances.map((lb) => (
                  <div key={lb.leaveType} className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">{lb.leaveType}</span>
                    <span className="tabular-nums text-slate-600">
                      {Math.max(0, lb.totalDays - lb.usedDays)} / {lb.totalDays} days left
                    </span>
                  </div>
                ))}
                <div className="border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                  Pending requests: {data.pendingRequests.leaves.length} leave(s),{' '}
                  {data.pendingRequests.corrections.length} correction(s)
                </div>
              </div>
            </Card>

            <Card title="Notifications" actions={<Bell className="h-4 w-4 text-slate-400" />}>
              <div className="space-y-2.5 max-h-56 overflow-y-auto text-xs">
                {data.notifications.length === 0 ? (
                  <p className="text-slate-400">No notifications yet.</p>
                ) : (
                  data.notifications.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => !n.isRead && void markNotificationRead(n.id)}
                      className={`rounded border p-2.5 cursor-pointer ${
                        n.isRead ? 'border-slate-100 bg-white' : 'border-teal-200 bg-teal-50/50'
                      }`}
                    >
                      <p className="font-medium text-slate-900">{n.title}</p>
                      <p className="text-[11px] text-slate-600 mt-0.5">{n.message}</p>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        </div>

        {/* Recent History */}
        <Card title="Recent Attendance Records" subtitle="Verified logs (contact admin via correction request for discrepancies)" noPadding>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Check-In</th>
                  <th className="px-4 py-3">Check-Out</th>
                  <th className="px-4 py-3">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentHistory.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 tabular-nums font-medium">{r.date}</td>
                    <td className="px-4 py-2.5">
                      <Badge value={r.status} />
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{r.method}</td>
                    <td className="px-4 py-2.5 font-mono">
                      {r.checkInTime ? new Date(r.checkInTime).toLocaleTimeString() : '-'}
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      {r.checkOutTime ? new Date(r.checkOutTime).toLocaleTimeString() : '-'}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-slate-600">
                      {r.workDurationMinutes != null ? (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" /> {Math.floor(r.workDurationMinutes / 60)}h{' '}
                          {r.workDurationMinutes % 60}m
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </UserLayout>
  );
}
