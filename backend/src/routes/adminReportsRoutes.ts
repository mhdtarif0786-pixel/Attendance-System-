import { Router } from 'express';
import { AttendanceStatus, Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { getPrisma } from '../db/prisma.js';
import {
  authenticateRequest,
  requireAdminPortal,
  requireAnyPermission,
  requireCsrf,
  requireMfaCompleted,
} from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { PERMISSIONS } from '../security/rbac.js';

export const adminReportsRouter = Router();

adminReportsRouter.use(authenticateRequest, requireMfaCompleted, requireCsrf, requireAdminPortal);

type ReportType =
  | 'daily'
  | 'monthly'
  | 'individual'
  | 'class'
  | 'department'
  | 'late'
  | 'absentee'
  | 'leave'
  | 'percentage';

async function buildReportData(params: {
  organizationId: string;
  type: ReportType;
  startDate: string;
  endDate: string;
  departmentId?: string;
  classId?: string;
  userId?: string;
}) {
  const prisma = getPrisma();
  const org = await prisma.organization.findUnique({ where: { id: params.organizationId } });

  if (params.type === 'leave') {
    const leaves = await prisma.leaveRequest.findMany({
      where: {
        organizationId: params.organizationId,
        startDate: { lte: params.endDate },
        endDate: { gte: params.startDate },
        ...(params.userId ? { userId: params.userId } : {}),
        ...(params.departmentId ? { user: { departmentId: params.departmentId } } : {}),
      },
      include: {
        user: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
            code: true,
            department: { select: { name: true } },
          },
        },
      },
      orderBy: { startDate: 'desc' },
    });

    return {
      title: `Leave Report (${params.startDate} to ${params.endDate})`,
      organizationName: org?.name ?? 'Organization',
      columns: ['Code', 'Name', 'Department', 'Leave Type', 'Start Date', 'End Date', 'Days', 'Status'],
      rows: leaves.map((l) => ({
        Code: l.user.code ?? '-',
        Name: `${l.user.firstName} ${l.user.lastName}`,
        Department: l.user.department?.name ?? '-',
        'Leave Type': l.leaveType,
        'Start Date': l.startDate,
        'End Date': l.endDate,
        Days: l.totalDays,
        Status: l.status,
      })),
    };
  }

  if (params.type === 'absentee') {
    const [activeUsers, presentRecords] = await Promise.all([
      prisma.user.findMany({
        where: {
          organizationId: params.organizationId,
          status: 'ACTIVE',
          ...(params.departmentId ? { departmentId: params.departmentId } : {}),
          ...(params.userId ? { id: params.userId } : {}),
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          code: true,
          department: { select: { name: true } },
        },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          organizationId: params.organizationId,
          date: { gte: params.startDate, lte: params.endDate },
          status: { in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE, AttendanceStatus.HALF_DAY] },
        },
        select: { userId: true, date: true },
      }),
    ]);

    const presentSet = new Set(presentRecords.map((r) => `${r.userId}:${r.date}`));
    const absentees = activeUsers
      .filter((u) => !presentSet.has(`${u.id}:${params.endDate}`))
      .map((u) => ({
        Code: u.code ?? '-',
        Name: `${u.firstName} ${u.lastName}`,
        Email: u.email,
        Department: u.department?.name ?? '-',
        Date: params.endDate,
        Status: 'ABSENT',
      }));

    return {
      title: `Absentee Report (${params.endDate})`,
      organizationName: org?.name ?? 'Organization',
      columns: ['Code', 'Name', 'Email', 'Department', 'Date', 'Status'],
      rows: absentees,
    };
  }

  const recordWhere: Prisma.AttendanceRecordWhereInput = {
    organizationId: params.organizationId,
    date: { gte: params.startDate, lte: params.endDate },
    ...(params.userId ? { userId: params.userId } : {}),
    ...(params.departmentId ? { user: { departmentId: params.departmentId } } : {}),
    ...(params.classId ? { session: { classId: params.classId } } : {}),
    ...(params.type === 'late' ? { lateMinutes: { gt: 0 } } : {}),
  };

  const records = await prisma.attendanceRecord.findMany({
    where: recordWhere,
    include: {
      user: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          code: true,
          department: { select: { id: true, name: true } },
        },
      },
      session: {
        select: {
          academicClass: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    take: 5000,
  });

  if (params.type === 'department') {
    const byDept = new Map<
      string,
      { department: string; total: number; present: number; late: number; absent: number }
    >();
    for (const r of records) {
      const name = r.user.department?.name ?? 'Unassigned';
      const cur = byDept.get(name) ?? { department: name, total: 0, present: 0, late: 0, absent: 0 };
      cur.total += 1;
      if (r.status === AttendanceStatus.PRESENT || r.status === AttendanceStatus.HALF_DAY) cur.present += 1;
      if (r.status === AttendanceStatus.LATE) {
        cur.present += 1;
        cur.late += 1;
      }
      if (r.status === AttendanceStatus.ABSENT) cur.absent += 1;
      byDept.set(name, cur);
    }
    return {
      title: `Department-wise Attendance Report (${params.startDate} to ${params.endDate})`,
      organizationName: org?.name ?? 'Organization',
      columns: ['Department', 'Total Records', 'Present', 'Late', 'Absent', 'Attendance %'],
      rows: Array.from(byDept.values()).map((d) => ({
        Department: d.department,
        'Total Records': d.total,
        Present: d.present,
        Late: d.late,
        Absent: d.absent,
        'Attendance %': d.total > 0 ? `${((d.present / d.total) * 100).toFixed(1)}%` : '0.0%',
      })),
    };
  }

  if (params.type === 'class') {
    const byClass = new Map<
      string,
      { className: string; total: number; present: number; late: number; absent: number }
    >();
    for (const r of records) {
      const name = r.session?.academicClass?.name ?? 'Daily / General';
      const cur = byClass.get(name) ?? { className: name, total: 0, present: 0, late: 0, absent: 0 };
      cur.total += 1;
      if (r.status === AttendanceStatus.PRESENT || r.status === AttendanceStatus.HALF_DAY) cur.present += 1;
      if (r.status === AttendanceStatus.LATE) {
        cur.present += 1;
        cur.late += 1;
      }
      if (r.status === AttendanceStatus.ABSENT) cur.absent += 1;
      byClass.set(name, cur);
    }
    return {
      title: `Class-wise Attendance Report (${params.startDate} to ${params.endDate})`,
      organizationName: org?.name ?? 'Organization',
      columns: ['Class', 'Total Records', 'Present', 'Late', 'Absent', 'Attendance %'],
      rows: Array.from(byClass.values()).map((c) => ({
        Class: c.className,
        'Total Records': c.total,
        Present: c.present,
        Late: c.late,
        Absent: c.absent,
        'Attendance %': c.total > 0 ? `${((c.present / c.total) * 100).toFixed(1)}%` : '0.0%',
      })),
    };
  }

  if (params.type === 'percentage' || params.type === 'monthly') {
    const byUser = new Map<
      string,
      {
        code: string;
        name: string;
        department: string;
        total: number;
        present: number;
        late: number;
        hours: number;
      }
    >();
    for (const r of records) {
      const cur = byUser.get(r.userId) ?? {
        code: r.user.code ?? '-',
        name: `${r.user.firstName} ${r.user.lastName}`,
        department: r.user.department?.name ?? '-',
        total: 0,
        present: 0,
        late: 0,
        hours: 0,
      };
      cur.total += 1;
      if (
        r.status === AttendanceStatus.PRESENT ||
        r.status === AttendanceStatus.LATE ||
        r.status === AttendanceStatus.HALF_DAY
      ) {
        cur.present += 1;
      }
      if (r.status === AttendanceStatus.LATE) cur.late += 1;
      cur.hours += (r.workDurationMinutes ?? 0) / 60;
      byUser.set(r.userId, cur);
    }

    return {
      title: `${params.type === 'monthly' ? 'Monthly' : 'Attendance Percentage'} Report (${params.startDate} to ${params.endDate})`,
      organizationName: org?.name ?? 'Organization',
      columns: ['Code', 'Name', 'Department', 'Days Recorded', 'Present', 'Late', 'Hours', 'Attendance %'],
      rows: Array.from(byUser.values()).map((u) => ({
        Code: u.code,
        Name: u.name,
        Department: u.department,
        'Days Recorded': u.total,
        Present: u.present,
        Late: u.late,
        Hours: u.hours.toFixed(1),
        'Attendance %': u.total > 0 ? `${((u.present / u.total) * 100).toFixed(1)}%` : '0.0%',
      })),
    };
  }

  // Daily, Individual, or Late detailed rows
  return {
    title: `${params.type.charAt(0).toUpperCase() + params.type.slice(1)} Attendance Report (${params.startDate} to ${params.endDate})`,
    organizationName: org?.name ?? 'Organization',
    columns: ['Date', 'Code', 'Name', 'Department', 'Status', 'Check In', 'Check Out', 'Late (m)', 'Method'],
    rows: records.map((r) => ({
      Date: r.date,
      Code: r.user.code ?? '-',
      Name: `${r.user.firstName} ${r.user.lastName}`,
      Department: r.user.department?.name ?? '-',
      Status: r.status,
      'Check In': r.checkInTime ? r.checkInTime.toISOString().slice(11, 16) : '-',
      'Check Out': r.checkOutTime ? r.checkOutTime.toISOString().slice(11, 16) : '-',
      'Late (m)': r.lateMinutes,
      Method: r.method,
    })),
  };
}

adminReportsRouter.get(
  '/',
  requireAnyPermission(PERMISSIONS.REPORTS_VIEW_ALL, PERMISSIONS.REPORTS_VIEW_SCOPE),
  asyncHandler(async (req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 8)}01`;
    const type = (typeof req.query.type === 'string' ? req.query.type : 'daily') as ReportType;
    const startDate = typeof req.query.startDate === 'string' && req.query.startDate ? req.query.startDate : monthStart;
    const endDate = typeof req.query.endDate === 'string' && req.query.endDate ? req.query.endDate : today;
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId ? req.query.departmentId : undefined;
    const classId = typeof req.query.classId === 'string' && req.query.classId ? req.query.classId : undefined;
    const userId = typeof req.query.userId === 'string' && req.query.userId ? req.query.userId : undefined;
    const format = String(req.query.format ?? 'json').toLowerCase();

    const report = await buildReportData({
      organizationId: req.auth!.organizationId,
      type,
      startDate,
      endDate,
      departmentId,
      classId,
      userId,
    });

    if (format === 'csv') {
      const header = report.columns.join(',') + '\n';
      const body = report.rows
        .map((row) =>
          report.columns
            .map((col) => `"${String((row as Record<string, unknown>)[col] ?? '').replace(/"/g, '""')}"`)
            .join(','),
        )
        .join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="report-${type}-${endDate}.csv"`);
      res.send(header + body);
      return;
    }

    if (format === 'xlsx') {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Attendance Report');
      sheet.addRow([report.organizationName]);
      sheet.addRow([report.title]);
      sheet.addRow([]);
      sheet.addRow(report.columns);
      for (const row of report.rows) {
        sheet.addRow(report.columns.map((col) => (row as Record<string, unknown>)[col] ?? ''));
      }
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', `attachment; filename="report-${type}-${endDate}.xlsx"`);
      const buffer = await workbook.xlsx.writeBuffer();
      res.send(Buffer.from(buffer));
      return;
    }

    if (format === 'pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="report-${type}-${endDate}.pdf"`);
      const doc = new PDFDocument({ margin: 36, size: 'A4', layout: 'landscape' });
      doc.pipe(res);

      doc.fontSize(16).text(report.organizationName, { align: 'left' });
      doc.fontSize(12).fillColor('#475569').text(report.title);
      doc.fontSize(9).text(`Generated: ${new Date().toISOString()}`);
      doc.moveDown(1);

      const colWidth = Math.floor((doc.page.width - 72) / report.columns.length);
      let y = doc.y;

      doc.fontSize(8).fillColor('#0f172a');
      report.columns.forEach((col, idx) => {
        doc.text(col, 36 + idx * colWidth, y, { width: colWidth - 4, ellipsis: true });
      });
      y += 16;
      doc.moveTo(36, y).lineTo(doc.page.width - 36, y).stroke('#cbd5e1');
      y += 6;

      for (const row of report.rows.slice(0, 400)) {
        if (y > doc.page.height - 50) {
          doc.addPage();
          y = 36;
        }
        report.columns.forEach((col, idx) => {
          doc.text(String((row as Record<string, unknown>)[col] ?? ''), 36 + idx * colWidth, y, {
            width: colWidth - 4,
            ellipsis: true,
          });
        });
        y += 14;
      }

      doc.end();
      return;
    }

    res.json(report);
  }),
);
