import { useCallback, useEffect, useState } from 'react';
import { QrCode, Plus, Edit3, AlertOctagon, RefreshCw } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, Modal } from '../../components/ui/Card';
import { Input, Pagination, Select } from '../../components/ui/FormControls';
import { ApiError, apiRequest } from '../../lib/api';

interface AttendanceRow {
  id: string;
  date: string;
  status: string;
  method: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  workDurationMinutes: number | null;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  notes: string | null;
  user: {
    id: string;
    firstName: string;
    lastName: string;
    code: string | null;
    department?: { name: string } | null;
  };
  session?: { title: string } | null;
}

interface SessionRow {
  id: string;
  title: string;
  sessionType: string;
  date: string;
  status: string;
  qrEnabled: boolean;
  gpsEnabled: boolean;
  _count: { records: number };
}

export function AdminAttendancePage() {
  const [tab, setTab] = useState<'records' | 'sessions' | 'duplicates'>('records');
  const [records, setRecords] = useState<AttendanceRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [date, setDate] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [lateOnly, setLateOnly] = useState(false);
  const [earlyOnly, setEarlyOnly] = useState(false);

  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [duplicates, setDuplicates] = useState<
    Array<{ user: { firstName: string; lastName: string; code: string | null }; date: string; count: number }>
  >([]);
  const [users, setUsers] = useState<Array<{ id: string; firstName: string; lastName: string; code: string | null }>>([]);
  const [feedback, setFeedback] = useState('');

  // Modals
  const [manualOpen, setManualOpen] = useState(false);
  const [editRecord, setEditRecord] = useState<AttendanceRow | null>(null);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [qrModal, setQrModal] = useState<{
    sessionId: string;
    title: string;
    qrDataUrl: string;
    token: string;
    rotationSeconds: number;
    secondsLeft: number;
  } | null>(null);

  const loadRecords = useCallback(
    async (page = 1) => {
      const qs = new URLSearchParams({ page: String(page), pageSize: '20' });
      if (date) qs.set('date', date);
      if (status) qs.set('status', status);
      if (search) qs.set('search', search);
      if (lateOnly) qs.set('lateOnly', 'true');
      if (earlyOnly) qs.set('earlyOnly', 'true');

      const res = await apiRequest<{
        records: AttendanceRow[];
        pagination: { page: number; totalPages: number; total: number };
      }>(`/api/admin/attendance?${qs.toString()}`);
      setRecords(res.records);
      setPagination(res.pagination);
    },
    [date, status, search, lateOnly, earlyOnly],
  );

  const loadSessions = useCallback(async () => {
    const res = await apiRequest<{ sessions: SessionRow[] }>('/api/admin/sessions');
    setSessions(res.sessions);
  }, []);

  const loadDuplicates = useCallback(async () => {
    const res = await apiRequest<{ duplicates: typeof duplicates }>('/api/admin/attendance/duplicates');
    setDuplicates(res.duplicates);
  }, []);

  useEffect(() => {
    void loadRecords(1);
  }, [loadRecords]);

  useEffect(() => {
    if (tab === 'sessions') void loadSessions();
    if (tab === 'duplicates') void loadDuplicates();
  }, [tab, loadSessions, loadDuplicates]);

  useEffect(() => {
    apiRequest<{ users: typeof users }>('/api/admin/users?pageSize=100')
      .then((res) => setUsers(res.users))
      .catch(() => {});
  }, []);

  // Rotating QR refresh loop while QR modal is open
  useEffect(() => {
    if (!qrModal) return;
    const interval = setInterval(() => {
      setQrModal((prev) => {
        if (!prev) return null;
        if (prev.secondsLeft <= 1) {
          void fetchQrForSession(prev.sessionId);
          return { ...prev, secondsLeft: prev.rotationSeconds };
        }
        return { ...prev, secondsLeft: prev.secondsLeft - 1 };
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [qrModal?.sessionId]);

  const fetchQrForSession = async (sessionId: string) => {
    const res = await apiRequest<{
      sessionId: string;
      title: string;
      qrDataUrl: string;
      token: string;
      rotationSeconds: number;
    }>(`/api/admin/sessions/${sessionId}/qr`);
    setQrModal({
      ...res,
      secondsLeft: res.rotationSeconds,
    });
  };

  const handleManualMark = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await apiRequest('/api/admin/attendance/manual', {
        method: 'POST',
        body: JSON.stringify({
          userId: form.get('userId'),
          date: form.get('date'),
          status: form.get('status'),
          reason: form.get('reason'),
        }),
      });
      setManualOpen(false);
      setFeedback('Attendance marked and recorded in audit log.');
      void loadRecords(1);
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Failed to mark attendance');
    }
  };

  const handleEditRecord = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editRecord) return;
    const form = new FormData(e.currentTarget);
    try {
      await apiRequest(`/api/admin/attendance/${editRecord.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: form.get('status'),
          reason: form.get('reason'),
        }),
      });
      setEditRecord(null);
      setFeedback('Verified attendance record updated with audit entry.');
      void loadRecords(pagination.page);
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Update failed');
    }
  };

  const handleCreateSession = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await apiRequest('/api/admin/sessions', {
        method: 'POST',
        body: JSON.stringify({
          title: form.get('title'),
          sessionType: form.get('sessionType'),
          date: form.get('date'),
          qrEnabled: true,
          gpsEnabled: form.get('gpsEnabled') === 'on',
        }),
      });
      setSessionOpen(false);
      setFeedback('Attendance session opened.');
      void loadSessions();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Failed to create session');
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Attendance &amp; QR Sessions</h1>
            <p className="text-xs text-slate-500">
              Monitor daily logs, manually mark with audit reason, and project rotating QR codes
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setSessionOpen(true)}>
              <QrCode className="h-3.5 w-3.5" /> New QR Session
            </Button>
            <Button size="sm" onClick={() => setManualOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Manual Mark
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

        <div className="flex gap-1 border-b border-slate-200 text-xs font-medium">
          {[
            { id: 'records', label: 'Attendance Records' },
            { id: 'sessions', label: 'QR / GPS Sessions' },
            { id: 'duplicates', label: 'Duplicate Check' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`border-b-2 px-4 py-2.5 transition-colors ${
                tab === t.id
                  ? 'border-blue-700 text-blue-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'records' && (
          <Card noPadding>
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4 text-xs">
              <input
                type="search"
                placeholder="Search user..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-1.5 min-w-[180px]"
              />
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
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
                <option value="ABSENT">Absent</option>
                <option value="HALF_DAY">Half Day</option>
                <option value="ON_LEAVE">On Leave</option>
              </select>
              <label className="inline-flex items-center gap-1.5 text-slate-600">
                <input
                  type="checkbox"
                  checked={lateOnly}
                  onChange={(e) => setLateOnly(e.target.checked)}
                />
                Late only
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-600">
                <input
                  type="checkbox"
                  checked={earlyOnly}
                  onChange={(e) => setEarlyOnly(e.target.checked)}
                />
                Early departures
              </label>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Department</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Method</th>
                    <th className="px-4 py-3">In / Out</th>
                    <th className="px-4 py-3">Late (m)</th>
                    <th className="px-4 py-3 text-right">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {records.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        No attendance records match the current filters.
                      </td>
                    </tr>
                  ) : (
                    records.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 tabular-nums font-medium">{r.date}</td>
                        <td className="px-4 py-3">
                          <span className="font-medium text-slate-900">
                            {r.user.firstName} {r.user.lastName}
                          </span>{' '}
                          <span className="font-mono text-[11px] text-slate-400">
                            {r.user.code ?? ''}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600">{r.user.department?.name ?? '-'}</td>
                        <td className="px-4 py-3">
                          <Badge value={r.status} />
                        </td>
                        <td className="px-4 py-3 text-slate-600">{r.method}</td>
                        <td className="px-4 py-3 font-mono text-slate-600">
                          {r.checkInTime ? new Date(r.checkInTime).toLocaleTimeString() : '-'} /{' '}
                          {r.checkOutTime ? new Date(r.checkOutTime).toLocaleTimeString() : '-'}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-slate-600">{r.lateMinutes}</td>
                        <td className="px-4 py-3 text-right">
                          <Button variant="ghost" size="sm" onClick={() => setEditRecord(r)}>
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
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
              onPageChange={(p) => void loadRecords(p)}
            />
          </Card>
        )}

        {tab === 'sessions' && (
          <Card title="Attendance Sessions" subtitle="Rotating QR codes refresh automatically to prevent token reuse" noPadding>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Title</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Records</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-medium text-slate-900">{s.title}</td>
                      <td className="px-4 py-3">{s.sessionType}</td>
                      <td className="px-4 py-3 tabular-nums">{s.date}</td>
                      <td className="px-4 py-3 tabular-nums">{s._count.records}</td>
                      <td className="px-4 py-3">
                        <Badge value={s.status} />
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {s.status === 'OPEN' && s.qrEnabled && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void fetchQrForSession(s.id)}
                          >
                            <QrCode className="h-3.5 w-3.5" /> Project Live QR
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {tab === 'duplicates' && (
          <Card title="Duplicate Entry Inspection" subtitle="Flags users with multiple entries on the same date">
            {duplicates.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md p-3">
                <AlertOctagon className="h-4 w-4" />
                No duplicate attendance entries detected.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {duplicates.map((d, idx) => (
                  <li key={idx} className="py-2.5 flex items-center justify-between">
                    <span>
                      <strong>
                        {d.user.firstName} {d.user.lastName}
                      </strong>{' '}
                      on <span className="font-mono">{d.date}</span>
                    </span>
                    <Badge value="LATE" label={`${d.count} entries`} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>

      {/* Manual Mark Modal */}
      <Modal open={manualOpen} onClose={() => setManualOpen(false)} title="Manual Attendance Marking">
        <form onSubmit={handleManualMark} className="space-y-3.5">
          <Select label="Select User" name="userId" required>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.firstName} {u.lastName} ({u.code ?? u.id.slice(0, 6)})
              </option>
            ))}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Date"
              name="date"
              type="date"
              defaultValue={new Date().toISOString().slice(0, 10)}
              required
            />
            <Select label="Status" name="status" defaultValue="PRESENT">
              <option value="PRESENT">Present</option>
              <option value="LATE">Late</option>
              <option value="HALF_DAY">Half Day</option>
              <option value="ABSENT">Absent</option>
              <option value="EXCUSED">Excused</option>
            </Select>
          </div>
          <Input
            label="Mandatory Audit Reason"
            name="reason"
            placeholder="e.g. Biometric scanner offline at West Gate"
            minLength={3}
            required
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setManualOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Attendance</Button>
          </div>
        </form>
      </Modal>

      {/* Edit Verified Record Modal */}
      <Modal
        open={Boolean(editRecord)}
        onClose={() => setEditRecord(null)}
        title="Edit Verified Attendance Record"
      >
        {editRecord && (
          <form onSubmit={handleEditRecord} className="space-y-3.5">
            <p className="text-xs text-slate-600">
              Modifying record for{' '}
              <strong>
                {editRecord.user.firstName} {editRecord.user.lastName}
              </strong>{' '}
              on <span className="font-mono">{editRecord.date}</span>.
            </p>
            <Select label="Updated Status" name="status" defaultValue={editRecord.status}>
              <option value="PRESENT">Present</option>
              <option value="LATE">Late</option>
              <option value="HALF_DAY">Half Day</option>
              <option value="ABSENT">Absent</option>
              <option value="EXCUSED">Excused</option>
            </Select>
            <Input
              label="Mandatory Reason (Logged in Audit Trail)"
              name="reason"
              minLength={3}
              required
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" type="button" onClick={() => setEditRecord(null)}>
                Cancel
              </Button>
              <Button type="submit">Update Record</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Create QR Session Modal */}
      <Modal open={sessionOpen} onClose={() => setSessionOpen(false)} title="Create Attendance Session">
        <form onSubmit={handleCreateSession} className="space-y-3.5">
          <Input label="Session Title" name="title" placeholder="Morning Check-In / CS-101 Lecture" required />
          <div className="grid grid-cols-2 gap-3">
            <Select label="Type" name="sessionType" defaultValue="DAILY">
              <option value="DAILY">Daily</option>
              <option value="CLASS">Class</option>
              <option value="SHIFT">Shift</option>
              <option value="EVENT">Event</option>
            </Select>
            <Input
              label="Date"
              name="date"
              type="date"
              defaultValue={new Date().toISOString().slice(0, 10)}
              required
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" name="gpsEnabled" /> Require GPS geofence check-in for this session
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" type="button" onClick={() => setSessionOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Open Session</Button>
          </div>
        </form>
      </Modal>

      {/* Live Rotating QR Projector Modal */}
      <Modal
        open={Boolean(qrModal)}
        onClose={() => setQrModal(null)}
        title={qrModal ? `Live Attendance QR — ${qrModal.title}` : ''}
      >
        {qrModal && (
          <div className="flex flex-col items-center space-y-4 text-center">
            <img
              src={qrModal.qrDataUrl}
              alt="Rotating Attendance QR Code"
              className="h-64 w-64 rounded-md border border-slate-200 p-2 bg-white"
            />
            <div className="text-xs text-slate-600">
              Rotates automatically in{' '}
              <span className="font-mono font-semibold text-blue-700">
                {qrModal.secondsLeft}s
              </span>
            </div>
            <div className="w-full rounded bg-slate-50 border border-slate-200 p-2.5 text-left">
              <p className="text-[10px] uppercase tracking-wider text-slate-400">
                Signed Token (for manual/scanner test)
              </p>
              <p className="mt-1 break-all font-mono text-[11px] text-slate-700 select-all">
                {qrModal.token}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void fetchQrForSession(qrModal.sessionId)}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Rotate Now
            </Button>
          </div>
        )}
      </Modal>
    </AdminLayout>
  );
}
