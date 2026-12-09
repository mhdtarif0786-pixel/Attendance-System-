import { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { AdminLayout } from '../../layouts/AdminLayout';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { apiRequest, downloadFile } from '../../lib/api';

const REPORT_TYPES = [
  { value: 'daily', label: 'Daily Attendance Report' },
  { value: 'monthly', label: 'Monthly Attendance Report' },
  { value: 'percentage', label: 'Attendance Percentage Report' },
  { value: 'department', label: 'Department-wise Report' },
  { value: 'class', label: 'Class-wise Report' },
  { value: 'late', label: 'Late Arrivals Report' },
  { value: 'absentee', label: 'Absentee Report' },
  { value: 'leave', label: 'Leave Report' },
  { value: 'individual', label: 'Individual User Report' },
];

export function AdminReportsPage() {
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [type, setType] = useState('daily');
  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(today);
  const [departmentId, setDepartmentId] = useState('');
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [report, setReport] = useState<{
    title: string;
    columns: string[];
    rows: Array<Record<string, unknown>>;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const buildQuery = useCallback(
    (format = 'json') => {
      const qs = new URLSearchParams({ type, startDate, endDate, format });
      if (departmentId) qs.set('departmentId', departmentId);
      return qs.toString();
    },
    [type, startDate, endDate, departmentId],
  );

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<typeof report>(`/api/admin/reports?${buildQuery('json')}`);
      setReport(res);
    } finally {
      setLoading(false);
    }
  }, [buildQuery]);

  useEffect(() => {
    apiRequest<{ departments: Array<{ id: string; name: string }> }>('/api/admin/structure')
      .then((res) => setDepartments(res.departments))
      .catch(() => {});
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  return (
    <AdminLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Reports &amp; Analytics Exports</h1>
            <p className="text-xs text-slate-500">
              Generate accurate attendance summaries and download in PDF, CSV, or Excel format
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void downloadFile(
                  `/api/admin/reports?${buildQuery('csv')}`,
                  `report-${type}-${endDate}.csv`,
                )
              }
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void downloadFile(
                  `/api/admin/reports?${buildQuery('xlsx')}`,
                  `report-${type}-${endDate}.xlsx`,
                )
              }
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
            </Button>
            <Button
              size="sm"
              onClick={() =>
                void downloadFile(
                  `/api/admin/reports?${buildQuery('pdf')}`,
                  `report-${type}-${endDate}.pdf`,
                )
              }
            >
              <FileText className="h-3.5 w-3.5" /> Export PDF
            </Button>
          </div>
        </div>

        <Card>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="space-y-1">
              <label className="block font-medium text-slate-700">Report Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2"
              >
                {REPORT_TYPES.map((rt) => (
                  <option key={rt.value} value={rt.value}>
                    {rt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="block font-medium text-slate-700">Start Date</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-medium text-slate-700">End Date</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-medium text-slate-700">Department Filter</label>
              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </Card>

        <Card
          title={report?.title ?? 'Report Preview'}
          subtitle={`${report?.rows.length ?? 0} row(s)`}
          noPadding
        >
          <div className="overflow-x-auto">
            {loading ? (
              <p className="p-8 text-center text-xs text-slate-400">Generating report...</p>
            ) : !report || report.rows.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-400">
                No records found for this report configuration.
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                  <tr>
                    {report.columns.map((col) => (
                      <th key={col} className="px-4 py-3">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/70">
                      {report.columns.map((col) => (
                        <td key={col} className="px-4 py-2.5 tabular-nums text-slate-700">
                          {String(row[col] ?? '-')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>
    </AdminLayout>
  );
}
