import crypto from 'node:crypto';
import { Router } from 'express';
import {
  AttendanceMethod,
  AttendanceStatus,
  HolidayType,
  Prisma,
  RequestStatus,
  SessionStatus,
  SessionType,
  UserStatus,
} from '@prisma/client';
import QRCode from 'qrcode';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import {
  getCache,
  invalidateOrgDashboardCache,
  orgDashboardCacheKey,
} from '../infrastructure/cache.js';
import {
  authenticateRequest,
  requireAdminPortal,
  requireAnyPermission,
  requireCsrf,
  requireMfaCompleted,
  requirePermission,
} from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { generateSignedQrToken } from '../security/crypto.js';
import { PERMISSIONS } from '../security/rbac.js';
import {
  evaluateCheckInStatus,
  evaluateCheckOutMetrics,
  formatDateInTimezone,
} from '../services/attendancePolicyService.js';
import { writeAuditLog } from '../services/auditService.js';
import { createNotification } from '../services/notificationService.js';

export const adminAttendanceRouter = Router();

adminAttendanceRouter.use(authenticateRequest, requireMfaCompleted, requireCsrf, requireAdminPortal);

// Live Dashboard Analytics (backed by real DB aggregations + Redis/Memory cache)
adminAttendanceRouter.get(
  '/dashboard',
  requireAnyPermission(PERMISSIONS.ATTENDANCE_READ_ALL, PERMISSIONS.ATTENDANCE_READ_SCOPE),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const org = await prisma.organization.findUnique({
      where: { id: auth.organizationId },
      include: { settings: true },
    });
    if (!org) throw new AppError(404, 'ORG_NOT_FOUND', 'Organization not found');

    const timezone = org.timezone || 'UTC';
    const targetDate =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : formatDateInTimezone(new Date(), timezone);
    const departmentId =
      typeof req.query.departmentId === 'string' && req.query.departmentId
        ? req.query.departmentId
        : undefined;

    const cacheKey = orgDashboardCacheKey(auth.organizationId, targetDate, departmentId);
    const cached = await getCache().get<Record<string, unknown>>(cacheKey);
    if (cached) {
      res.json({ ...cached, cached: true });
      return;
    }

    const userWhere: Prisma.UserWhereInput = {
      organizationId: auth.organizationId,
      status: UserStatus.ACTIVE,
      ...(departmentId ? { departmentId } : {}),
    };

    const sevenDaysAgo = new Date(`${targetDate}T00:00:00Z`);
    sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 6);
    const weekStartStr = sevenDaysAgo.toISOString().slice(0, 10);

    const thirtyDaysAgo = new Date(`${targetDate}T00:00:00Z`);
    thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 29);
    const monthStartStr = thirtyDaysAgo.toISOString().slice(0, 10);

    const [
      totalRegisteredUsers,
      todayRecords,
      pendingCorrections,
      pendingLeaves,
      trendRecords,
      departments,
      recentActivities,
    ] = await Promise.all([
      prisma.user.count({ where: userWhere }),
      prisma.attendanceRecord.findMany({
        where: {
          organizationId: auth.organizationId,
          date: targetDate,
          ...(departmentId ? { user: { departmentId } } : {}),
        },
        select: {
          userId: true,
          status: true,
          lateMinutes: true,
          earlyDepartureMinutes: true,
          user: { select: { departmentId: true } },
        },
      }),
      prisma.attendanceCorrectionRequest.count({
        where: { organizationId: auth.organizationId, status: RequestStatus.PENDING },
      }),
      prisma.leaveRequest.count({
        where: { organizationId: auth.organizationId, status: RequestStatus.PENDING },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          organizationId: auth.organizationId,
          date: { gte: monthStartStr, lte: targetDate },
          ...(departmentId ? { user: { departmentId } } : {}),
        },
        select: { date: true, status: true, userId: true },
      }),
      prisma.department.findMany({
        where: { organizationId: auth.organizationId },
        select: {
          id: true,
          name: true,
          code: true,
          _count: { select: { users: true } },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          organizationId: auth.organizationId,
          ...(departmentId ? { user: { departmentId } } : {}),
        },
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              code: true,
              department: { select: { name: true } },
            },
          },
          session: { select: { id: true, title: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 12,
      }),
    ]);

    // Deduplicate per-user daily presence so class sessions + daily check-in don't overcount headcount
    const userBestStatus = new Map<string, { status: AttendanceStatus; late: boolean; early: boolean; deptId: string | null }>();
    for (const r of todayRecords) {
      const prev = userBestStatus.get(r.userId);
      const isLate = r.status === AttendanceStatus.LATE || r.lateMinutes > 0;
      const isEarly = r.earlyDepartureMinutes > 0;
      if (!prev) {
        userBestStatus.set(r.userId, {
          status: r.status,
          late: isLate,
          early: isEarly,
          deptId: r.user.departmentId,
        });
      } else {
        prev.late = prev.late || isLate;
        prev.early = prev.early || isEarly;
      }
    }

    let presentToday = 0;
    let lateArrivals = 0;
    let earlyDepartures = 0;
    let onLeaveToday = 0;
    let explicitAbsent = 0;

    const deptPresentCount = new Map<string, number>();

    for (const info of userBestStatus.values()) {
      if (
        info.status === AttendanceStatus.PRESENT ||
        info.status === AttendanceStatus.LATE ||
        info.status === AttendanceStatus.HALF_DAY
      ) {
        presentToday += 1;
        if (info.deptId) {
          deptPresentCount.set(info.deptId, (deptPresentCount.get(info.deptId) ?? 0) + 1);
        }
      } else if (info.status === AttendanceStatus.ON_LEAVE) {
        onLeaveToday += 1;
      } else if (info.status === AttendanceStatus.ABSENT) {
        explicitAbsent += 1;
      }
      if (info.late) lateArrivals += 1;
      if (info.early) earlyDepartures += 1;
    }

    const absentToday = Math.max(
      explicitAbsent,
      totalRegisteredUsers - presentToday - onLeaveToday,
    );
    const attendancePercentage =
      totalRegisteredUsers > 0
        ? Math.round((presentToday / totalRegisteredUsers) * 1000) / 10
        : 0;

    // Group 30-day & 7-day trends by date
    const byDate = new Map<string, { present: Set<string>; late: Set<string>; absent: Set<string> }>();
    for (const rec of trendRecords) {
      let bucket = byDate.get(rec.date);
      if (!bucket) {
        bucket = { present: new Set(), late: new Set(), absent: new Set() };
        byDate.set(rec.date, bucket);
      }
      if (
        rec.status === AttendanceStatus.PRESENT ||
        rec.status === AttendanceStatus.LATE ||
        rec.status === AttendanceStatus.HALF_DAY
      ) {
        bucket.present.add(rec.userId);
      }
      if (rec.status === AttendanceStatus.LATE) bucket.late.add(rec.userId);
      if (rec.status === AttendanceStatus.ABSENT) bucket.absent.add(rec.userId);
    }

    const monthlyTrend: Array<{
      date: string;
      present: number;
      late: number;
      absent: number;
      rate: number;
    }> = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(`${targetDate}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - i);
      const dateStr = d.toISOString().slice(0, 10);
      const bucket = byDate.get(dateStr);
      const present = bucket?.present.size ?? 0;
      const late = bucket?.late.size ?? 0;
      const absent =
        totalRegisteredUsers > 0 ? Math.max(bucket?.absent.size ?? 0, totalRegisteredUsers - present) : 0;
      const rate =
        totalRegisteredUsers > 0 ? Math.round((present / totalRegisteredUsers) * 1000) / 10 : 0;
      monthlyTrend.push({ date: dateStr, present, late, absent, rate });
    }

    const weeklyTrend = monthlyTrend.filter((d) => d.date >= weekStartStr);

    const departmentBreakdown = departments.map((dept) => {
      const total = dept._count.users;
      const present = deptPresentCount.get(dept.id) ?? 0;
      return {
        id: dept.id,
        name: dept.name,
        code: dept.code,
        totalUsers: total,
        presentCount: present,
        attendanceRate: total > 0 ? Math.round((present / total) * 1000) / 10 : 0,
      };
    });

    const payload = {
      date: targetDate,
      summary: {
        totalRegisteredUsers,
        presentToday,
        absentToday,
        lateArrivals,
        earlyDepartures,
        onLeaveToday,
        pendingCorrections,
        pendingLeaves,
        attendancePercentage,
      },
      weeklyTrend,
      monthlyTrend,
      departmentBreakdown,
      recentActivities,
    };

    await getCache().set(cacheKey, payload, 30);
    res.json({ ...payload, cached: false });
  }),
);

// Query attendance records with pagination & filters
adminAttendanceRouter.get(
  '/attendance',
  requireAnyPermission(PERMISSIONS.ATTENDANCE_READ_ALL, PERMISSIONS.ATTENDANCE_READ_SCOPE),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 25)));
    const date = typeof req.query.date === 'string' && req.query.date ? req.query.date : undefined;
    const startDate =
      typeof req.query.startDate === 'string' && req.query.startDate ? req.query.startDate : undefined;
    const endDate =
      typeof req.query.endDate === 'string' && req.query.endDate ? req.query.endDate : undefined;
    const departmentId =
      typeof req.query.departmentId === 'string' && req.query.departmentId
        ? req.query.departmentId
        : undefined;
    const branchId =
      typeof req.query.branchId === 'string' && req.query.branchId ? req.query.branchId : undefined;
    const classId =
      typeof req.query.classId === 'string' && req.query.classId ? req.query.classId : undefined;
    const status =
      typeof req.query.status === 'string' && req.query.status
        ? (req.query.status as AttendanceStatus)
        : undefined;
    const method =
      typeof req.query.method === 'string' && req.query.method
        ? (req.query.method as AttendanceMethod)
        : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const lateOnly = req.query.lateOnly === 'true';
    const earlyOnly = req.query.earlyOnly === 'true';

    const where: Prisma.AttendanceRecordWhereInput = {
      organizationId: auth.organizationId,
      ...(date ? { date } : {}),
      ...(!date && (startDate || endDate)
        ? {
            date: {
              ...(startDate ? { gte: startDate } : {}),
              ...(endDate ? { lte: endDate } : {}),
            },
          }
        : {}),
      ...(status ? { status } : {}),
      ...(method ? { method } : {}),
      ...(lateOnly ? { lateMinutes: { gt: 0 } } : {}),
      ...(earlyOnly ? { earlyDepartureMinutes: { gt: 0 } } : {}),
      ...(classId ? { session: { classId } } : {}),
      ...(departmentId || branchId || search
        ? {
            user: {
              ...(departmentId ? { departmentId } : {}),
              ...(branchId ? { branchId } : {}),
              ...(search
                ? {
                    OR: [
                      { firstName: { contains: search, mode: 'insensitive' } },
                      { lastName: { contains: search, mode: 'insensitive' } },
                      { email: { contains: search, mode: 'insensitive' } },
                      { code: { contains: search, mode: 'insensitive' } },
                    ],
                  }
                : {}),
            },
          }
        : {}),
    };

    const prisma = getPrisma();
    const [total, records] = await Promise.all([
      prisma.attendanceRecord.count({ where }),
      prisma.attendanceRecord.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              code: true,
              department: { select: { id: true, name: true } },
              branch: { select: { id: true, name: true } },
            },
          },
          session: { select: { id: true, title: true, sessionType: true } },
          markedBy: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    res.json({
      records,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  }),
);

// Detect potential duplicate attendance entries
adminAttendanceRouter.get(
  '/attendance/duplicates',
  requireAnyPermission(PERMISSIONS.ATTENDANCE_READ_ALL, PERMISSIONS.ATTENDANCE_READ_SCOPE),
  asyncHandler(async (req, res) => {
    const orgId = req.auth!.organizationId;
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;

    const records = await getPrisma().attendanceRecord.findMany({
      where: {
        organizationId: orgId,
        ...(date ? { date } : {}),
      },
      include: {
        user: { select: { id: true, firstName: true, lastName: true, email: true, code: true } },
        session: { select: { id: true, title: true } },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
    });

    const grouped = new Map<string, typeof records>();
    for (const r of records) {
      const key = `${r.userId}:${r.date}`;
      const list = grouped.get(key) ?? [];
      list.push(r);
      grouped.set(key, list);
    }

    const duplicates = Array.from(grouped.values())
      .filter((list) => list.length > 1 || list.some((r) => r.isDuplicateFlagged))
      .map((entries) => ({
        user: entries[0].user,
        date: entries[0].date,
        count: entries.length,
        entries,
      }));

    res.json({ duplicates });
  }),
);

// Manual administrative attendance marking (mandatory reason)
adminAttendanceRouter.post(
  '/attendance/manual',
  requireAnyPermission(PERMISSIONS.ATTENDANCE_MARK_ALL, PERMISSIONS.ATTENDANCE_MARK_SCOPE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        userId: z.string().min(1),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        status: z.nativeEnum(AttendanceStatus),
        sessionId: z.string().optional(),
        checkInTime: z.string().datetime().optional(),
        checkOutTime: z.string().datetime().optional(),
        reason: z.string().min(3, 'A mandatory reason is required for manual marking').max(500),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();

    const [org, targetUser] = await Promise.all([
      prisma.organization.findUnique({ where: { id: auth.organizationId }, include: { settings: true } }),
      prisma.user.findFirst({
        where: { id: body.userId, organizationId: auth.organizationId },
      }),
    ]);

    if (!org || !targetUser) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Target user not found in organization');
    }

    const sessionKey = body.sessionId ? `SESSION:${body.sessionId}` : `DAILY:${body.date}`;
    const isPresentLike =
      body.status === AttendanceStatus.PRESENT ||
      body.status === AttendanceStatus.LATE ||
      body.status === AttendanceStatus.HALF_DAY;
    const checkIn = body.checkInTime
      ? new Date(body.checkInTime)
      : isPresentLike
        ? new Date(`${body.date}T09:00:00Z`)
        : null;
    const checkOut = body.checkOutTime ? new Date(body.checkOutTime) : null;
    const duration =
      checkIn && checkOut && checkOut > checkIn
        ? Math.round((checkOut.getTime() - checkIn.getTime()) / 60_000)
        : null;

    const record = await prisma.$transaction(async (tx) => {
      const existing = await tx.attendanceRecord.findUnique({
        where: {
          organizationId_userId_sessionKey: {
            organizationId: auth.organizationId,
            userId: targetUser.id,
            sessionKey,
          },
        },
      });

      const saved = existing
        ? await tx.attendanceRecord.update({
            where: { id: existing.id },
            data: {
              status: body.status,
              checkInTime: checkIn,
              checkOutTime: checkOut,
              workDurationMinutes: duration,
              method: AttendanceMethod.ADMIN_MARK,
              notes: body.reason,
              markedById: auth.userId,
              isVerified: true,
            },
          })
        : await tx.attendanceRecord.create({
            data: {
              organizationId: auth.organizationId,
              userId: targetUser.id,
              sessionId: body.sessionId ?? null,
              sessionKey,
              date: body.date,
              checkInTime: checkIn,
              checkOutTime: checkOut,
              workDurationMinutes: duration,
              status: body.status,
              method: AttendanceMethod.ADMIN_MARK,
              notes: body.reason,
              markedById: auth.userId,
              isVerified: true,
            },
          });

      await writeAuditLog(
        {
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: existing ? 'ATTENDANCE_ADMIN_UPDATED' : 'ATTENDANCE_ADMIN_MARKED',
          resourceType: 'AttendanceRecord',
          resourceId: saved.id,
          reason: body.reason,
          beforeState: existing,
          afterState: saved,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
        tx,
      );

      await createNotification({
        organizationId: auth.organizationId,
        userId: targetUser.id,
        userEmail: targetUser.email,
        type: 'ATTENDANCE_MARKED',
        title: 'Attendance Updated by Administrator',
        message: `Your attendance for ${body.date} was marked as ${body.status}. Reason: ${body.reason}`,
        tx,
      });

      return saved;
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.status(201).json({ record });
  }),
);

// Edit verified attendance record (requires ATTENDANCE_EDIT_VERIFIED + mandatory reason)
adminAttendanceRouter.patch(
  '/attendance/:recordId',
  requirePermission(PERMISSIONS.ATTENDANCE_EDIT_VERIFIED),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        status: z.nativeEnum(AttendanceStatus).optional(),
        checkInTime: z.string().datetime().nullable().optional(),
        checkOutTime: z.string().datetime().nullable().optional(),
        reason: z.string().min(3, 'Audit reason is mandatory when editing attendance').max(500),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();

    const existing = await prisma.attendanceRecord.findFirst({
      where: { id: String(req.params.recordId), organizationId: auth.organizationId },
      include: { user: { select: { id: true, email: true } } },
    });
    if (!existing) throw new AppError(404, 'RECORD_NOT_FOUND', 'Attendance record not found');

    const org = await prisma.organization.findUnique({
      where: { id: auth.organizationId },
      include: { settings: true },
    });

    const nextCheckIn =
      body.checkInTime !== undefined
        ? body.checkInTime
          ? new Date(body.checkInTime)
          : null
        : existing.checkInTime;
    const nextCheckOut =
      body.checkOutTime !== undefined
        ? body.checkOutTime
          ? new Date(body.checkOutTime)
          : null
        : existing.checkOutTime;

    let nextStatus = body.status ?? existing.status;
    let lateMinutes = existing.lateMinutes;
    let earlyDepartureMinutes = existing.earlyDepartureMinutes;
    let workDurationMinutes = existing.workDurationMinutes;

    if (org?.settings && nextCheckIn && !body.status) {
      const evalIn = evaluateCheckInStatus(nextCheckIn, {
        ...org.settings,
        timezone: org.timezone,
      });
      nextStatus = evalIn.status;
      lateMinutes = evalIn.lateMinutes;
    }

    if (org?.settings && nextCheckIn && nextCheckOut) {
      const evalOut = evaluateCheckOutMetrics(nextCheckIn, nextCheckOut, nextStatus, {
        ...org.settings,
        timezone: org.timezone,
      });
      workDurationMinutes = evalOut.workDurationMinutes;
      earlyDepartureMinutes = evalOut.earlyDepartureMinutes;
      if (!body.status) nextStatus = evalOut.status;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.attendanceRecord.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          checkInTime: nextCheckIn,
          checkOutTime: nextCheckOut,
          workDurationMinutes,
          lateMinutes,
          earlyDepartureMinutes,
          notes: body.reason,
          markedById: auth.userId,
        },
      });

      await writeAuditLog(
        {
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: 'ATTENDANCE_RECORD_EDITED',
          resourceType: 'AttendanceRecord',
          resourceId: existing.id,
          reason: body.reason,
          beforeState: existing,
          afterState: saved,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
        tx,
      );

      await createNotification({
        organizationId: auth.organizationId,
        userId: existing.user.id,
        userEmail: existing.user.email,
        type: 'ATTENDANCE_EDITED',
        title: 'Attendance Record Modified',
        message: `Your attendance for ${existing.date} was updated to ${nextStatus}. Reason: ${body.reason}`,
        tx,
      });

      return saved;
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.json({ record: updated });
  }),
);

// Attendance Sessions & Rotating QR
adminAttendanceRouter.get(
  '/sessions',
  requirePermission(PERMISSIONS.SESSIONS_MANAGE),
  asyncHandler(async (req, res) => {
    const sessions = await getPrisma().attendanceSession.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: {
        academicClass: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
        subject: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        shift: { select: { id: true, name: true } },
        _count: { select: { records: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ sessions });
  }),
);

adminAttendanceRouter.post(
  '/sessions',
  requirePermission(PERMISSIONS.SESSIONS_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        title: z.string().min(2).max(120),
        sessionType: z.nativeEnum(SessionType).default(SessionType.DAILY),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        classId: z.string().optional(),
        sectionId: z.string().optional(),
        subjectId: z.string().optional(),
        departmentId: z.string().optional(),
        shiftId: z.string().optional(),
        branchId: z.string().optional(),
        qrEnabled: z.boolean().default(true),
        gpsEnabled: z.boolean().default(false),
        geofenceLat: z.number().min(-90).max(90).optional(),
        geofenceLng: z.number().min(-180).max(180).optional(),
        geofenceRadiusMeters: z.number().int().min(10).max(50_000).optional(),
      })
      .parse(req.body);

    const auth = req.auth!;
    const session = await getPrisma().attendanceSession.create({
      data: {
        organizationId: auth.organizationId,
        title: body.title,
        sessionType: body.sessionType,
        date: body.date,
        classId: body.classId || null,
        sectionId: body.sectionId || null,
        subjectId: body.subjectId || null,
        departmentId: body.departmentId || null,
        shiftId: body.shiftId || null,
        branchId: body.branchId || null,
        qrSecret: crypto.randomBytes(24).toString('hex'),
        qrEnabled: body.qrEnabled,
        gpsEnabled: body.gpsEnabled,
        geofenceLat: body.geofenceLat ?? null,
        geofenceLng: body.geofenceLng ?? null,
        geofenceRadiusMeters: body.geofenceRadiusMeters ?? null,
        createdById: auth.userId,
        startsAt: new Date(),
      },
    });
    res.status(201).json({ session });
  }),
);

adminAttendanceRouter.get(
  '/sessions/:id/qr',
  requirePermission(PERMISSIONS.SESSIONS_MANAGE),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const [session, settings] = await Promise.all([
      prisma.attendanceSession.findFirst({
        where: { id: String(req.params.id), organizationId: auth.organizationId },
      }),
      prisma.organizationSettings.findUnique({ where: { organizationId: auth.organizationId } }),
    ]);

    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Attendance session not found');
    if (session.status !== SessionStatus.OPEN) {
      throw new AppError(400, 'SESSION_CLOSED', 'Cannot generate QR for a closed session');
    }

    const rotation = settings?.qrRotationSeconds ?? 30;
    const { token, expiresAt } = generateSignedQrToken(
      auth.organizationId,
      session.id,
      session.qrSecret,
      rotation,
    );
    const qrDataUrl = await QRCode.toDataURL(token, { width: 280, margin: 2 });

    res.json({
      sessionId: session.id,
      title: session.title,
      token,
      qrDataUrl,
      expiresAt,
      rotationSeconds: rotation,
    });
  }),
);

adminAttendanceRouter.post(
  '/sessions/:id/close',
  requirePermission(PERMISSIONS.SESSIONS_MANAGE),
  asyncHandler(async (req, res) => {
    const session = await getPrisma().attendanceSession.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
    });
    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Attendance session not found');

    const updated = await getPrisma().attendanceSession.update({
      where: { id: session.id },
      data: { status: SessionStatus.CLOSED, endsAt: new Date() },
    });
    res.json({ session: updated });
  }),
);

// Correction Requests Review
adminAttendanceRouter.get(
  '/corrections',
  requireAnyPermission(PERMISSIONS.CORRECTIONS_REVIEW_ALL, PERMISSIONS.CORRECTIONS_REVIEW_SCOPE),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? (req.query.status as RequestStatus) : undefined;
    const corrections = await getPrisma().attendanceCorrectionRequest.findMany({
      where: {
        organizationId: req.auth!.organizationId,
        ...(status ? { status } : {}),
      },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            code: true,
            department: { select: { name: true } },
          },
        },
        attendanceRecord: true,
        reviewedBy: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ corrections });
  }),
);

adminAttendanceRouter.post(
  '/corrections/:id/review',
  requireAnyPermission(PERMISSIONS.CORRECTIONS_REVIEW_ALL, PERMISSIONS.CORRECTIONS_REVIEW_SCOPE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        decision: z.enum(['APPROVED', 'REJECTED']),
        reviewNote: z.string().max(400).optional(),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();
    const request = await prisma.attendanceCorrectionRequest.findFirst({
      where: { id: String(req.params.id), organizationId: auth.organizationId },
      include: { user: { select: { id: true, email: true } } },
    });

    if (!request) throw new AppError(404, 'NOT_FOUND', 'Correction request not found');
    if (request.status !== RequestStatus.PENDING) {
      throw new AppError(400, 'ALREADY_REVIEWED', 'Correction request has already been reviewed');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const reviewed = await tx.attendanceCorrectionRequest.update({
        where: { id: request.id },
        data: {
          status: body.decision === 'APPROVED' ? RequestStatus.APPROVED : RequestStatus.REJECTED,
          reviewedById: auth.userId,
          reviewNote: body.reviewNote ?? null,
          reviewedAt: new Date(),
        },
      });

      if (body.decision === 'APPROVED') {
        const checkIn = request.requestedCheckIn;
        const checkOut = request.requestedCheckOut;
        const duration =
          checkIn && checkOut && checkOut > checkIn
            ? Math.round((checkOut.getTime() - checkIn.getTime()) / 60_000)
            : undefined;

        if (request.attendanceRecordId) {
          await tx.attendanceRecord.update({
            where: { id: request.attendanceRecordId },
            data: {
              status: request.requestedStatus,
              ...(checkIn !== undefined ? { checkInTime: checkIn } : {}),
              ...(checkOut !== undefined ? { checkOutTime: checkOut } : {}),
              ...(duration !== undefined ? { workDurationMinutes: duration } : {}),
              markedById: auth.userId,
              notes: `Correction approved: ${request.reason}`,
            },
          });
        } else {
          const sessionKey = `DAILY:${request.targetDate}`;
          await tx.attendanceRecord.upsert({
            where: {
              organizationId_userId_sessionKey: {
                organizationId: auth.organizationId,
                userId: request.userId,
                sessionKey,
              },
            },
            update: {
              status: request.requestedStatus,
              checkInTime: checkIn,
              checkOutTime: checkOut,
              workDurationMinutes: duration ?? null,
              markedById: auth.userId,
            },
            create: {
              organizationId: auth.organizationId,
              userId: request.userId,
              sessionKey,
              date: request.targetDate,
              status: request.requestedStatus,
              checkInTime: checkIn,
              checkOutTime: checkOut,
              workDurationMinutes: duration ?? null,
              method: AttendanceMethod.ADMIN_MARK,
              markedById: auth.userId,
              notes: `Correction approved: ${request.reason}`,
            },
          });
        }
      }

      await writeAuditLog(
        {
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: `CORRECTION_${body.decision}`,
          resourceType: 'AttendanceCorrectionRequest',
          resourceId: request.id,
          reason: body.reviewNote,
          afterState: reviewed,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
        tx,
      );

      await createNotification({
        organizationId: auth.organizationId,
        userId: request.userId,
        userEmail: request.user.email,
        type: 'CORRECTION_REVIEWED',
        title: `Attendance Correction ${body.decision}`,
        message: `Your correction request for ${request.targetDate} was ${body.decision.toLowerCase()}.`,
        sendEmail: true,
        tx,
      });

      return reviewed;
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.json({ correction: updated });
  }),
);

// Leave Requests Review
adminAttendanceRouter.get(
  '/leaves',
  requireAnyPermission(PERMISSIONS.LEAVE_APPROVE_ALL, PERMISSIONS.LEAVE_APPROVE_SCOPE),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? (req.query.status as RequestStatus) : undefined;
    const leaves = await getPrisma().leaveRequest.findMany({
      where: {
        organizationId: req.auth!.organizationId,
        ...(status ? { status } : {}),
      },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            code: true,
            department: { select: { name: true } },
          },
        },
        reviewedBy: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ leaves });
  }),
);

adminAttendanceRouter.post(
  '/leaves/:id/review',
  requireAnyPermission(PERMISSIONS.LEAVE_APPROVE_ALL, PERMISSIONS.LEAVE_APPROVE_SCOPE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        decision: z.enum(['APPROVED', 'REJECTED']),
        reviewNote: z.string().max(400).optional(),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();
    const leave = await prisma.leaveRequest.findFirst({
      where: { id: String(req.params.id), organizationId: auth.organizationId },
      include: { user: { select: { id: true, email: true } } },
    });

    if (!leave) throw new AppError(404, 'NOT_FOUND', 'Leave request not found');
    if (leave.status !== RequestStatus.PENDING) {
      throw new AppError(400, 'ALREADY_REVIEWED', 'Leave request has already been reviewed');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const reviewed = await tx.leaveRequest.update({
        where: { id: leave.id },
        data: {
          status: body.decision === 'APPROVED' ? RequestStatus.APPROVED : RequestStatus.REJECTED,
          reviewedById: auth.userId,
          reviewNote: body.reviewNote ?? null,
          reviewedAt: new Date(),
        },
      });

      if (body.decision === 'APPROVED') {
        const year = Number(leave.startDate.slice(0, 4));
        const balance = await tx.leaveBalance.findUnique({
          where: {
            organizationId_userId_leaveType_year: {
              organizationId: auth.organizationId,
              userId: leave.userId,
              leaveType: leave.leaveType,
              year,
            },
          },
        });
        if (balance) {
          await tx.leaveBalance.update({
            where: { id: balance.id },
            data: { usedDays: balance.usedDays + leave.totalDays },
          });
        }

        // Mark ON_LEAVE attendance records for each date in leave range
        const cursor = new Date(`${leave.startDate}T00:00:00Z`);
        const end = new Date(`${leave.endDate}T00:00:00Z`);
        while (cursor <= end) {
          const dStr = cursor.toISOString().slice(0, 10);
          const sessionKey = `DAILY:${dStr}`;
          await tx.attendanceRecord.upsert({
            where: {
              organizationId_userId_sessionKey: {
                organizationId: auth.organizationId,
                userId: leave.userId,
                sessionKey,
              },
            },
            update: { status: AttendanceStatus.ON_LEAVE, notes: `Approved ${leave.leaveType} leave` },
            create: {
              organizationId: auth.organizationId,
              userId: leave.userId,
              sessionKey,
              date: dStr,
              status: AttendanceStatus.ON_LEAVE,
              method: AttendanceMethod.ADMIN_MARK,
              markedById: auth.userId,
              notes: `Approved ${leave.leaveType} leave`,
            },
          });
          cursor.setUTCDate(cursor.getUTCDate() + 1);
        }
      }

      await writeAuditLog(
        {
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: `LEAVE_${body.decision}`,
          resourceType: 'LeaveRequest',
          resourceId: leave.id,
          reason: body.reviewNote,
          afterState: reviewed,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
        tx,
      );

      await createNotification({
        organizationId: auth.organizationId,
        userId: leave.userId,
        userEmail: leave.user.email,
        type: 'LEAVE_REVIEWED',
        title: `Leave Request ${body.decision}`,
        message: `Your ${leave.leaveType} leave (${leave.startDate} to ${leave.endDate}) was ${body.decision.toLowerCase()}.`,
        sendEmail: true,
        tx,
      });

      return reviewed;
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.json({ leave: updated });
  }),
);

// Holidays Calendar CRUD
adminAttendanceRouter.get(
  '/holidays',
  asyncHandler(async (req, res) => {
    const holidays = await getPrisma().holiday.findMany({
      where: { organizationId: req.auth!.organizationId },
      orderBy: { date: 'asc' },
    });
    res.json({ holidays });
  }),
);

adminAttendanceRouter.post(
  '/holidays',
  requirePermission(PERMISSIONS.HOLIDAYS_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(2).max(100),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        type: z.nativeEnum(HolidayType).default(HolidayType.PUBLIC),
        description: z.string().max(300).optional(),
      })
      .parse(req.body);

    const holiday = await getPrisma().holiday.create({
      data: {
        organizationId: req.auth!.organizationId,
        name: body.name,
        date: body.date,
        type: body.type,
        description: body.description ?? null,
      },
    });
    res.status(201).json({ holiday });
  }),
);

adminAttendanceRouter.delete(
  '/holidays/:id',
  requirePermission(PERMISSIONS.HOLIDAYS_MANAGE),
  asyncHandler(async (req, res) => {
    const holiday = await getPrisma().holiday.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
    });
    if (!holiday) throw new AppError(404, 'NOT_FOUND', 'Holiday not found');
    await getPrisma().holiday.delete({ where: { id: holiday.id } });
    res.json({ deleted: true });
  }),
);
