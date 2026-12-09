import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Input, Select } from '../../components/ui/FormControls';
import { ApiError, apiRequest } from '../../lib/api';

interface OrgDetail {
  id: string;
  name: string;
  slug: string;
  type: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  timezone: string;
  subscriptionPlan: string;
  subscriptionStatus: string;
  settings: {
    workStartTime: string;
    workEndTime: string;
    gracePeriodMinutes: number;
    lateThresholdMinutes: number;
    earlyDepartureMinutes: number;
    halfDayThresholdMinutes: number;
    minAttendancePercent: number;
    allowManualCheckIn: boolean;
    allowQrCheckIn: boolean;
    allowGpsCheckIn: boolean;
    allowAdminMarking: boolean;
    geofenceLat: number | null;
    geofenceLng: number | null;
    geofenceRadiusMeters: number;
    qrRotationSeconds: number;
    requireMfaForAdmins: boolean;
  };
}

export function AdminOrganizationPage() {
  const [org, setOrg] = useState<OrgDetail | null>(null);
  const [structure, setStructure] = useState<{
    branches: Array<{ id: string; name: string; code: string }>;
    departments: Array<{ id: string; name: string; code: string }>;
    classes: Array<{ id: string; name: string; code: string }>;
    sections: Array<{ id: string; name: string; academicClass?: { name: string } }>;
    subjects: Array<{ id: string; name: string; code: string }>;
    shifts: Array<{ id: string; name: string; startTime: string; endTime: string }>;
  } | null>(null);
  const [feedback, setFeedback] = useState('');

  const loadAll = useCallback(async () => {
    const [oRes, sRes] = await Promise.all([
      apiRequest<{ organization: OrgDetail }>('/api/admin/organization'),
      apiRequest<typeof structure>('/api/admin/structure'),
    ]);
    setOrg(oRes.organization);
    setStructure(sRes);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const saveProfile = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await apiRequest('/api/admin/organization', {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.get('name'),
          type: form.get('type'),
          timezone: form.get('timezone'),
          address: form.get('address') || null,
          phone: form.get('phone') || null,
        }),
      });
      setFeedback('Organization profile updated.');
      void loadAll();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Save failed');
    }
  };

  const saveSettings = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      const latRaw = String(form.get('geofenceLat') ?? '').trim();
      const lngRaw = String(form.get('geofenceLng') ?? '').trim();
      await apiRequest('/api/admin/organization/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          workStartTime: form.get('workStartTime'),
          workEndTime: form.get('workEndTime'),
          gracePeriodMinutes: Number(form.get('gracePeriodMinutes')),
          lateThresholdMinutes: Number(form.get('lateThresholdMinutes')),
          minAttendancePercent: Number(form.get('minAttendancePercent')),
          qrRotationSeconds: Number(form.get('qrRotationSeconds')),
          allowManualCheckIn: form.get('allowManualCheckIn') === 'on',
          allowQrCheckIn: form.get('allowQrCheckIn') === 'on',
          allowGpsCheckIn: form.get('allowGpsCheckIn') === 'on',
          geofenceLat: latRaw ? Number(latRaw) : null,
          geofenceLng: lngRaw ? Number(lngRaw) : null,
          geofenceRadiusMeters: Number(form.get('geofenceRadiusMeters') || 150),
        }),
      });
      setFeedback('Attendance policies and methods saved.');
      void loadAll();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Settings update failed');
    }
  };

  const createEntity = async (endpoint: string, payload: Record<string, unknown>, e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      await apiRequest(endpoint, { method: 'POST', body: JSON.stringify(payload) });
      e.currentTarget.reset();
      setFeedback('Structure item added.');
      void loadAll();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Creation failed');
    }
  };

  if (!org) {
    return (
      <AdminLayout>
        <p className="text-sm text-slate-500">Loading organization settings...</p>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Organization &amp; Structure</h1>
            <p className="text-xs text-slate-500">
              Plan: <span className="font-medium text-slate-700">{org.subscriptionPlan}</span> &bull; Status:{' '}
              <span className="font-medium text-emerald-700">{org.subscriptionStatus}</span>
            </p>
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

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card title="Organization Profile">
            <form onSubmit={saveProfile} className="space-y-3.5">
              <Input label="Organization Name" name="name" defaultValue={org.name} required />
              <div className="grid grid-cols-2 gap-3">
                <Select label="Organization Type" name="type" defaultValue={org.type}>
                  <option value="COMPANY">Company</option>
                  <option value="SCHOOL">School</option>
                  <option value="COLLEGE">College</option>
                  <option value="UNIVERSITY">University</option>
                </Select>
                <Input label="Timezone" name="timezone" defaultValue={org.timezone} required />
              </div>
              <Input label="Address" name="address" defaultValue={org.address ?? ''} />
              <Input label="Phone" name="phone" defaultValue={org.phone ?? ''} />
              <Button type="submit">Save Profile</Button>
            </form>
          </Card>

          <Card title="Attendance Policies &amp; Geofencing">
            <form onSubmit={saveSettings} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <Input label="Work Start Time" name="workStartTime" defaultValue={org.settings.workStartTime} />
                <Input label="Work End Time" name="workEndTime" defaultValue={org.settings.workEndTime} />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Input
                  label="Grace (min)"
                  name="gracePeriodMinutes"
                  type="number"
                  defaultValue={org.settings.gracePeriodMinutes}
                />
                <Input
                  label="Late (min)"
                  name="lateThresholdMinutes"
                  type="number"
                  defaultValue={org.settings.lateThresholdMinutes}
                />
                <Input
                  label="Min % Target"
                  name="minAttendancePercent"
                  type="number"
                  defaultValue={org.settings.minAttendancePercent}
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Input
                  label="Geofence Lat"
                  name="geofenceLat"
                  defaultValue={org.settings.geofenceLat ?? ''}
                  placeholder="37.7897"
                />
                <Input
                  label="Geofence Lng"
                  name="geofenceLng"
                  defaultValue={org.settings.geofenceLng ?? ''}
                  placeholder="-122.4014"
                />
                <Input
                  label="Radius (m)"
                  name="geofenceRadiusMeters"
                  type="number"
                  defaultValue={org.settings.geofenceRadiusMeters}
                />
              </div>
              <Input
                label="QR Rotation Interval (seconds)"
                name="qrRotationSeconds"
                type="number"
                defaultValue={org.settings.qrRotationSeconds}
              />
              <div className="flex flex-wrap gap-4 text-xs text-slate-700 pt-1">
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" name="allowManualCheckIn" defaultChecked={org.settings.allowManualCheckIn} />
                  Manual Check-In
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" name="allowQrCheckIn" defaultChecked={org.settings.allowQrCheckIn} />
                  QR Code Check-In
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" name="allowGpsCheckIn" defaultChecked={org.settings.allowGpsCheckIn} />
                  GPS Geofence Check-In
                </label>
              </div>
              <Button type="submit">Update Policies</Button>
            </form>
          </Card>
        </div>

        {/* Structure Builders */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <Card title={`Departments (${structure?.departments.length ?? 0})`}>
            <form
              onSubmit={(e) => {
                const f = new FormData(e.currentTarget);
                void createEntity('/api/admin/departments', { name: f.get('name'), code: f.get('code') }, e);
              }}
              className="space-y-2.5 mb-4"
            >
              <Input name="name" placeholder="Department Name" required />
              <Input name="code" placeholder="Code (e.g. ENG)" required />
              <Button size="sm" type="submit" className="w-full">
                Add Department
              </Button>
            </form>
            <ul className="divide-y divide-slate-100 text-xs">
              {structure?.departments.map((d) => (
                <li key={d.id} className="py-1.5 flex justify-between">
                  <span className="font-medium">{d.name}</span>
                  <span className="font-mono text-slate-400">{d.code}</span>
                </li>
              ))}
            </ul>
          </Card>

          <Card title={`Classes (${structure?.classes.length ?? 0})`}>
            <form
              onSubmit={(e) => {
                const f = new FormData(e.currentTarget);
                void createEntity('/api/admin/classes', { name: f.get('name'), code: f.get('code') }, e);
              }}
              className="space-y-2.5 mb-4"
            >
              <Input name="name" placeholder="Class Name (e.g. Grade 11)" required />
              <Input name="code" placeholder="Code (e.g. G11)" required />
              <Button size="sm" type="submit" className="w-full">
                Add Class
              </Button>
            </form>
            <ul className="divide-y divide-slate-100 text-xs">
              {structure?.classes.map((c) => (
                <li key={c.id} className="py-1.5 flex justify-between">
                  <span className="font-medium">{c.name}</span>
                  <span className="font-mono text-slate-400">{c.code}</span>
                </li>
              ))}
            </ul>
          </Card>

          <Card title={`Shifts (${structure?.shifts.length ?? 0})`}>
            <form
              onSubmit={(e) => {
                const f = new FormData(e.currentTarget);
                void createEntity(
                  '/api/admin/shifts',
                  { name: f.get('name'), startTime: f.get('startTime'), endTime: f.get('endTime') },
                  e,
                );
              }}
              className="space-y-2.5 mb-4"
            >
              <Input name="name" placeholder="Shift Name (e.g. Night Shift)" required />
              <div className="grid grid-cols-2 gap-2">
                <Input name="startTime" defaultValue="09:00" required />
                <Input name="endTime" defaultValue="17:30" required />
              </div>
              <Button size="sm" type="submit" className="w-full">
                Add Shift
              </Button>
            </form>
            <ul className="divide-y divide-slate-100 text-xs">
              {structure?.shifts.map((s) => (
                <li key={s.id} className="py-1.5 flex justify-between">
                  <span className="font-medium">{s.name}</span>
                  <span className="font-mono text-slate-400">
                    {s.startTime} - {s.endTime}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </AdminLayout>
  );
}
