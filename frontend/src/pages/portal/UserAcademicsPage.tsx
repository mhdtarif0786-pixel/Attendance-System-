import { useCallback, useEffect, useState } from 'react';
import { QrCode, CheckCircle2 } from 'lucide-react';
import { UserLayout } from '../../layouts/UserLayout';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, Modal } from '../../components/ui/Card';
import { Input } from '../../components/ui/FormControls';
import { apiRequest } from '../../lib/api';

interface AcademicsData {
  minAttendancePercent: number;
  subjectAttendance: Array<{
    subjectId: string;
    name: string;
    code: string;
    total: number;
    present: number;
    percentage: number;
    shortageWarning: boolean;
  }>;
  teachingAssignments: {
    subjects: Array<{
      id: string;
      name: string;
      code: string;
      academicClass?: { id: string; name: string } | null;
      enrollments: Array<{
        student: { id: string; firstName: string; lastName: string; code: string | null };
      }>;
    }>;
    sessions: Array<{ id: string; title: string; date: string; status: string }>;
  } | null;
}

export function UserAcademicsPage() {
  const [data, setData] = useState<AcademicsData | null>(null);
  const [feedback, setFeedback] = useState('');
  const [qrModal, setQrModal] = useState<{ qrDataUrl: string; token: string } | null>(null);
  const [statuses, setStatuses] = useState<Record<string, string>>({});

  const loadData = useCallback(async () => {
    const res = await apiRequest<AcademicsData>('/api/portal/academics');
    setData(res);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const markClassAttendance = async (
    subject: NonNullable<AcademicsData['teachingAssignments']>['subjects'][number],
    e: React.FormEvent<HTMLFormElement>,
  ) => {
    e.preventDefault();
    if (!subject.academicClass || subject.enrollments.length === 0) return;
    const form = new FormData(e.currentTarget);
    const entries = subject.enrollments.map((enr) => ({
      studentId: enr.student.id,
      status: statuses[enr.student.id] ?? 'PRESENT',
    }));
    await apiRequest('/api/portal/academics/mark-class', {
      method: 'POST',
      body: JSON.stringify({
        title: String(form.get('title') || `${subject.code} Class`),
        date: String(form.get('date')),
        classId: subject.academicClass.id,
        subjectId: subject.id,
        entries,
      }),
    });
    setFeedback(`Saved class attendance for ${subject.name} (${entries.length} student(s)).`);
    void loadData();
  };

  const openSessionQr = async (sessionId: string) => {
    const res = await apiRequest<{ qrDataUrl: string; token: string }>(
      `/api/portal/academics/sessions/${sessionId}/qr`,
    );
    setQrModal(res);
  };

  return (
    <UserLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Academic Attendance</h1>
          <p className="text-xs text-slate-500">
            Subject-wise student attendance tracking &amp; faculty class roll call
          </p>
        </div>

        {feedback && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" />
            <span>{feedback}</span>
          </div>
        )}

        {/* Student Subject Breakdown */}
        {data && data.subjectAttendance.length > 0 && (
          <Card title="My Subject-Wise Attendance" subtitle={`Required minimum: ${data.minAttendancePercent}%`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {data.subjectAttendance.map((s) => (
                <div
                  key={s.subjectId}
                  className={`rounded-md border p-4 ${
                    s.shortageWarning ? 'border-amber-300 bg-amber-50/50' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs text-slate-500">{s.code}</span>
                    {s.shortageWarning && <Badge value="LATE" label="Shortage" />}
                  </div>
                  <p className="mt-1 text-sm font-semibold text-slate-900">{s.name}</p>
                  <p className="mt-2 text-xl font-semibold tabular-nums text-slate-900">
                    {s.percentage}%{' '}
                    <span className="text-xs font-normal text-slate-500">
                      ({s.present}/{s.total} sessions)
                    </span>
                  </p>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Teacher Class Marking */}
        {data?.teachingAssignments && (
          <div className="space-y-5">
            {data.teachingAssignments.subjects.map((subj) => (
              <Card
                key={subj.id}
                title={`Roll Call: ${subj.name} (${subj.code})`}
                subtitle={subj.academicClass?.name ?? 'Assigned Subject'}
              >
                {subj.enrollments.length === 0 ? (
                  <p className="text-xs text-slate-400">No students enrolled in this subject yet.</p>
                ) : (
                  <form onSubmit={(e) => void markClassAttendance(subj, e)} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Input label="Session Title" name="title" defaultValue={`${subj.code} Lecture`} required />
                      <Input
                        label="Date"
                        name="date"
                        type="date"
                        defaultValue={new Date().toISOString().slice(0, 10)}
                        required
                      />
                    </div>
                    <div className="divide-y divide-slate-100 rounded border border-slate-200">
                      {subj.enrollments.map((enr) => (
                        <div key={enr.student.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                          <div>
                            <p className="font-medium text-slate-900">
                              {enr.student.firstName} {enr.student.lastName}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">{enr.student.code ?? '-'}</p>
                          </div>
                          <select
                            value={statuses[enr.student.id] ?? 'PRESENT'}
                            onChange={(e) =>
                              setStatuses((prev) => ({ ...prev, [enr.student.id]: e.target.value }))
                            }
                            className="rounded border border-slate-300 px-2.5 py-1 text-xs"
                          >
                            <option value="PRESENT">Present</option>
                            <option value="LATE">Late</option>
                            <option value="ABSENT">Absent</option>
                            <option value="EXCUSED">Excused</option>
                          </select>
                        </div>
                      ))}
                    </div>
                    <Button type="submit">Submit Class Attendance</Button>
                  </form>
                )}
              </Card>
            ))}

            <Card title="Recent Class Sessions &amp; QR" noPadding>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Title</th>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">QR Code</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.teachingAssignments.sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-2.5 font-medium">{s.title}</td>
                      <td className="px-4 py-2.5 tabular-nums">{s.date}</td>
                      <td className="px-4 py-2.5">
                        <Badge value={s.status} />
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Button size="sm" variant="secondary" onClick={() => void openSessionQr(s.id)}>
                          <QrCode className="h-3.5 w-3.5" /> Show QR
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

      <Modal open={Boolean(qrModal)} onClose={() => setQrModal(null)} title="Class Session QR Code">
        {qrModal && (
          <div className="flex flex-col items-center space-y-3">
            <img src={qrModal.qrDataUrl} alt="Class QR Code" className="h-60 w-60 rounded border p-2" />
            <p className="break-all font-mono text-[11px] text-slate-600 select-all">{qrModal.token}</p>
          </div>
        )}
      </Modal>
    </UserLayout>
  );
}
