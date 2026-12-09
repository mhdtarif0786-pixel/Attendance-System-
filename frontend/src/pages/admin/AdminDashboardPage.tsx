import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  AreaChart,
  Area,
} from 'recharts';
import {
  Users,
  UserCheck,
  UserX,
  Clock,
  AlertTriangle,
  Percent,
  RefreshCw,
} from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { apiRequest } from '../../lib/api';

interface DashboardData {
  date: string;
  cached?: boolean;
  summary: {
    totalRegisteredUsers: number;
    presentToday: number;
    absentToday: number;
    lateArrivals: number;
    earlyDepartures: number;
    onLeaveToday: number;
    pendingCorrections: number;
    pendingLeaves: number;
    attendancePercentage: number;
  };
  weeklyTrend: Array<{ date: string; present: number; late: number; absent: number; rate: number }>;
  monthlyTrend: Array<{ date: string; present: number; late: number; absent: number; rate: number }>;
  departmentBreakdown: Array<{
    id: string;
    name: string;
    code: string;
    totalUsers: number;
    presentCount: number;
    attendanceRate: number;
  }>;
  recentActivities: Array<{
    id: string;
    date: string;
    status: string;
    method: string;
    checkInTime: string | null;
    updatedAt: string;
    user: {
      firstName: string;
      lastName: string;
      code: string | null;
      department?: { name: string } | null;
    };
  }>;
}

export function AdminDashboardPage() {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [departmentId, setDepartmentId] = useState('');
  const [trendRange, setTrendRange] = useState<'weekly' | 'monthly'>('weekly');
  const [data, setData] = useState<DashboardData | null>(null);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ date });
      if (departmentId) qs.set('departmentId', departmentId);
      const res = await apiRequest<DashboardData>(`/api/admin/dashboard?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [date, departmentId]);

  useEffect(() => {
    apiRequest<{ departments: Array<{ id: string; name: string }> }>('/api/admin/structure')
      .then((res) => setDepartments(res.departments))
      .catch(() => {});
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const kpis = data
    ? [
        {
          label: 'Total Registered Users',
          value: data.summary.totalRegisteredUsers,
          icon: Users,
          accent: 'text-slate-700',
        },
        {
          label: 'Present Today',
          value: data.summary.presentToday,
          icon: UserCheck,
          accent: 'text-emerald-700',
        },
        {
          label: 'Absent Today',
          value: data.summary.absentToday,
          icon: UserX,
          accent: 'text-rose-700',
        },
        {
          label: 'Late Arrivals',
          value: data.summary.lateArrivals,
          icon: Clock,
          accent: 'text-amber-700',
        },
        {
          label: 'Early Departures',
          value: data.summary.earlyDepartures,
          icon: Clock,
          accent: 'text-slate-700',
        },
        {
          label: 'Pending Corrections',
          value: data.summary.pendingCorrections,
          icon: AlertTriangle,
          accent: 'text-amber-700',
        },
        {
          label: 'Attendance Rate',
          value: `${data.summary.attendancePercentage}%`,
          icon: Percent,
          accent: 'text-blue-700',
        },
      ]
    : [];

  const trendSeries = data ? (trendRange === 'weekly' ? data.weeklyTrend : data.monthlyTrend) : [];

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header & Live Filters */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Attendance Overview</h1>
            <p className="text-xs text-slate-500">
              Real-time database metrics &bull; {data?.summary.pendingLeaves ?? 0} pending leave
              requests
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="date"
              aria-label="Filter by date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
            />
            <select
              aria-label="Filter by department"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <Button variant="secondary" size="sm" onClick={() => void loadDashboard()}>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
            {error}
          </div>
        )}

        {/* KPI Row */}
        {loading && !data ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="h-24 animate-pulse rounded-lg border border-slate-200 bg-white" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {kpis.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-xs"
                >
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-[11px] font-medium text-slate-500 leading-tight">
                      {item.label}
                    </span>
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                  </div>
                  <p className={`mt-2 text-2xl font-semibold tabular-nums ${item.accent}`}>
                    {item.value}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {/* Charts Row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card
            title="Attendance Trend"
            subtitle={trendRange === 'weekly' ? 'Last 7 days presence' : 'Last 30 days presence'}
            className="lg:col-span-2"
            actions={
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTrendRange('weekly')}
                  className={`rounded px-2.5 py-1 font-medium ${
                    trendRange === 'weekly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                  }`}
                >
                  7D
                </button>
                <button
                  type="button"
                  onClick={() => setTrendRange('monthly')}
                  className={`rounded px-2.5 py-1 font-medium ${
                    trendRange === 'monthly'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  30D
                </button>
              </div>
            }
          >
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={(v) => String(v).slice(5)} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={false} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="present"
                    name="Present"
                    stroke="#1d4ed8"
                    fill="#dbeafe"
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="late"
                    name="Late"
                    stroke="#d97706"
                    fill="#fef3c7"
                    strokeWidth={1.5}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card title="Department Attendance" subtitle={`Breakdown for ${date}`}>
            <div className="h-64 w-full">
              {data && data.departmentBreakdown.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.departmentBreakdown} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} unit="%" />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={100}
                      tick={{ fontSize: 11, fill: '#334155' }}
                    />
                    <Tooltip />
                    <Bar dataKey="attendanceRate" name="Rate %" fill="#0f766e" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">
                  No departments configured yet
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Recent Attendance Activity Table */}
        <Card title="Recent Attendance Activity" subtitle="Latest verified check-ins and updates" noPadding>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">Member</th>
                  <th className="px-5 py-3">Code</th>
                  <th className="px-5 py-3">Department</th>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Method</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Check-In</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data && data.recentActivities.length > 0 ? (
                  data.recentActivities.map((act) => (
                    <tr key={act.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3 font-medium text-slate-900">
                        {act.user.firstName} {act.user.lastName}
                      </td>
                      <td className="px-5 py-3 font-mono text-slate-500">
                        {act.user.code ?? '-'}
                      </td>
                      <td className="px-5 py-3 text-slate-600">
                        {act.user.department?.name ?? '-'}
                      </td>
                      <td className="px-5 py-3 tabular-nums text-slate-700">{act.date}</td>
                      <td className="px-5 py-3 text-slate-600">{act.method.replace('_', ' ')}</td>
                      <td className="px-5 py-3">
                        <Badge value={act.status} />
                      </td>
                      <td className="px-5 py-3 font-mono text-slate-600">
                        {act.checkInTime ? new Date(act.checkInTime).toLocaleTimeString() : '-'}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="px-5 py-8 text-center text-slate-400">
                      No attendance activity recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </AdminLayout>
  );
}
