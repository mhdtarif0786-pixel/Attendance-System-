import crypto from 'node:crypto';
import { Router } from 'express';
import {
  AttendanceMethod,
  AttendanceStatus,
  LeaveType,
  Prisma,
  RequestStatus,
  SessionStatus,
  SessionType,
} from '@prisma/client';
import QRCode from 'qrcode';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { getCache, invalidateOrgDashboardCache } from '../infrastructure/cache.js';
import {
  authenticateRequest,
  requireAnyPermission,
  requireCsrf,
  requireMfaCompleted,
} from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import {
  generateSignedQrToken,
  hashPassword,
  verifyPassword,
  verifySignedQrToken,
} from '../security/crypto.js';
import { validateGeofence } from '../security/geofence.js';
import { PERMISSIONS } from '../security/rbac.js';
import {
  evaluateCheckInStatus,
  evaluateCheckOutMetrics,
  formatDateInTimezone,
} from '../services/attendancePolicyService.js';
import { writeAuditLog } from '../services/auditService.js';
import { createNotification } from '../services/notificationService.js';

export const portalRouter = Router();

portalRouter.use(authenticateRequest, requireMfaCompleted, requireCsrf);

// Adaptive User Portal Dashboard
portalRouter.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();

    const [org, user] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: auth.organizationId },
        include: { settings: true },
      }),
      prisma.user.findUnique({
        where: { id: auth.userId },
        include: {
          department: { select: { id: true, name: true, code: true } },
          branch: { select: { id: true, name: true, code: true } },
          studentProfile: true,
          teacherProfile: true,
          employeeProfile: { include: { shift: true } },
          enrollments: {
            include: {
              academicClass: { select: { id: true, name: true, code: true } },
              section: { select: { id: true, name: true } },
              subject: { select: { id: true, name: true, code: true } },
            },
          },
        },
      }),
    ]);

    if (!org || !user) throw new AppError(404, 'NOT_FOUND', 'User or organization not found');

    const timezone = org.timezone || 'UTC';
    const today = formatDateInTimezone(new Date(), timezone);
    const monthPrefix = today.slice(0, 7);

    const [
      todayRecords,
      monthRecords,
      recentHistory,
      leaveBalances,
      pendingCorrections,
      pendingLeaves,
      notifications,
      openSessions,
      holidays,
    ] = await Promise.all([
      prisma.attendanceRecord.findMany({
        where: { organizationId: auth.organizationId, userId: auth.userId, date: today },
        include: { session: { select: { id: true, title: true, sessionType: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.attendanceRecord.findMany({
        where: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          date: { startsWith: monthPrefix },
        },
        orderBy: { date: 'asc' },
      }),
      prisma.attendanceRecord.findMany({
        where: { organizationId: auth.organizationId, userId: auth.userId },
        include: { session: { select: { id: true, title: true } } },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 10,
      }),
      prisma.leaveBalance.findMany({
        where: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          year: Number(today.slice(0, 4)),
        },
      }),
      prisma.attendanceCorrectionRequest.findMany({
        where: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          status: RequestStatus.PENDING,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.leaveRequest.findMany({
        where: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          status: RequestStatus.PENDING,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.notification.findMany({
        where: { organizationId: auth.organizationId, userId: auth.userId },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.attendanceSession.findMany({
        where: { organizationId: auth.organizationId, status: SessionStatus.OPEN, date: today },
        select: {
          id: true,
          title: true,
          sessionType: true,
          qrEnabled: true,
          gpsEnabled: true,
          classId: true,
          subjectId: true,
          departmentId: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.holiday.findMany({
        where: { organizationId: auth.organizationId, date: { startsWith: monthPrefix } },
        orderBy: { date: 'asc' },
      }),
    ]);

    const dailyRecord = todayRecords.find((r) => r.sessionKey === `DAILY:${today}`) ?? todayRecords[0] ?? null;

    // Deduplicate daily presence across month for attendance percentage
    const dayStatusMap = new Map<string, AttendanceStatus>();
    let totalWorkMinutesMonth = 0;
    for (const r of monthRecords) {
      totalWorkMinutesMonth += r.workDurationMinutes ?? 0;
      if (!dayStatusMap.has(r.date)) {
        dayStatusMap.set(r.date, r.status);
      }
    }

    let presentDays = 0;
    let countedDays = 0;
    for (const st of dayStatusMap.values()) {
      if (st !== AttendanceStatus.ON_LEAVE && st !== AttendanceStatus.EXCUSED) {
        countedDays += 1;
        if (
          st === AttendanceStatus.PRESENT ||
          st === AttendanceStatus.LATE ||
          st === AttendanceStatus.HALF_DAY
        ) {
          presentDays += 1;
        }
      }
    }

    const monthlyPercentage =
      countedDays > 0 ? Math.round((presentDays / countedDays) * 1000) / 10 : 100;
    const minPercent = org.settings?.minAttendancePercent ?? 75;
    const shortageWarning = countedDays >= 3 && monthlyPercentage < minPercent;

    const calendar = Array.from(dayStatusMap.entries()).map(([date, status]) => ({
      date,
      status,
    }));

    res.json({
      today,
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
        type: org.type,
        timezone: org.timezone,
      },
      allowedMethods: {
        manual: org.settings?.allowManualCheckIn ?? true,
        qr: org.settings?.allowQrCheckIn ?? true,
        gps: org.settings?.allowGpsCheckIn ?? false,
      },
      policy: {
        workStartTime: user.employeeProfile?.shift?.startTime ?? org.settings?.workStartTime ?? '09:00',
        workEndTime: user.employeeProfile?.shift?.endTime ?? org.settings?.workEndTime ?? '17:00',
        minAttendancePercent: minPercent,
      },
      profile: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        code: user.code,
        phone: user.phone,
        department: user.department,
        branch: user.branch,
        roles: auth.roles.map((r) => r.roleCode),
        studentProfile: user.studentProfile,
        teacherProfile: user.teacherProfile,
        employeeProfile: user.employeeProfile,
        enrollments: user.enrollments,
      },
      todayStatus: dailyRecord,
      monthlyStats: {
        percentage: monthlyPercentage,
        presentDays,
        countedDays,
        totalHours: Math.round((totalWorkMinutesMonth / 60) * 10) / 10,
        shortageWarning,
        minAttendancePercent: minPercent,
      },
      calendar,
      holidays,
      recentHistory,
      leaveBalances,
      pendingRequests: {
        corrections: pendingCorrections,
        leaves: pendingLeaves,
      },
      notifications,
      openSessions,
    });
  }),
);

// Check-in (Manual, QR, or GPS with strict server-side verification)
portalRouter.post(
  '/attendance/check-in',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        method: z.enum(['MANUAL', 'QR', 'GPS']).default('MANUAL'),
        sessionId: z.string().optional(),
        qrToken: z.string().optional(),
        latitude: z.number().optional(),
        longitude: z.number().optional(),
        notes: z.string().max(300).optional(),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();

    const [org, user] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: auth.organizationId },
        include: { settings: true },
      }),
      prisma.user.findUnique({
        where: { id: auth.userId },
        include: { branch: true, employeeProfile: { include: { shift: true } } },
      }),
    ]);

    if (!org || !org.settings || !user) {
      throw new AppError(404, 'ORG_NOT_FOUND', 'Organization or user settings not found');
    }

    const now = new Date();
    const today = formatDateInTimezone(now, org.timezone);
    let targetSessionId: string | null = body.sessionId ?? null;
    let targetSession = targetSessionId
      ? await prisma.attendanceSession.findFirst({
          where: { id: targetSessionId, organizationId: auth.organizationId },
        })
      : null;

    // Validate QR method
    if (body.method === 'QR') {
      if (!org.settings.allowQrCheckIn) {
        throw new AppError(403, 'METHOD_DISABLED', 'QR code attendance is disabled for your organization');
      }
      if (!body.qrToken) {
        throw new AppError(400, 'QR_TOKEN_REQUIRED', 'QR token is required for QR check-in');
      }
      // Decode sessionId from token payload first if not explicitly passed
      const [dataPart] = body.qrToken.split('.');
      let decodedSessionId = targetSessionId;
      if (!decodedSessionId && dataPart) {
        try {
          const parsed = JSON.parse(Buffer.from(dataPart, 'base64url').toString('utf8')) as {
            sessionId?: string;
          };
          decodedSessionId = parsed.sessionId ?? null;
        } catch {
          throw new AppError(400, 'INVALID_QR_TOKEN', 'Malformed QR token');
        }
      }
      if (!decodedSessionId) {
        throw new AppError(400, 'INVALID_QR_TOKEN', 'QR token missing session reference');
      }

      targetSession = await prisma.attendanceSession.findFirst({
        where: { id: decodedSessionId, organizationId: auth.organizationId },
      });
      if (!targetSession) {
        throw new AppError(404, 'SESSION_NOT_FOUND', 'QR attendance session not found for your organization');
      }
      if (targetSession.status !== SessionStatus.OPEN || !targetSession.qrEnabled) {
        throw new AppError(400, 'SESSION_CLOSED', 'Attendance session is closed or QR disabled');
      }
      targetSessionId = targetSession.id;

      const verification = verifySignedQrToken(
        body.qrToken,
        auth.organizationId,
        targetSession.qrSecret,
        now.getTime(),
      );
      if (!verification.valid) {
        throw new AppError(400, 'INVALID_QR_TOKEN', verification.reason ?? 'QR verification failed');
      }
    } else if (body.method === 'GPS') {
      const gpsAllowed = org.settings.allowGpsCheckIn || Boolean(targetSession?.gpsEnabled);
      if (!gpsAllowed) {
        throw new AppError(403, 'METHOD_DISABLED', 'GPS geofenced attendance is not enabled');
      }
      if (body.latitude == null || body.longitude == null) {
        throw new AppError(400, 'LOCATION_REQUIRED', 'Location coordinates are required for GPS check-in');
      }

      const targetLat =
        targetSession?.geofenceLat ?? user.branch?.geofenceLat ?? org.settings.geofenceLat;
      const targetLng =
        targetSession?.geofenceLng ?? user.branch?.geofenceLng ?? org.settings.geofenceLng;
      const radiusMeters =
        targetSession?.geofenceRadiusMeters ??
        user.branch?.geofenceRadiusMeters ??
        org.settings.geofenceRadiusMeters;

      const geoResult = validateGeofence({
        userLat: body.latitude,
        userLng: body.longitude,
        targetLat,
        targetLng,
        radiusMeters,
      });
      if (!geoResult.allowed) {
        throw new AppError(403, 'OUTSIDE_GEOFENCE', geoResult.reason ?? 'Outside authorized geofence');
      }
    } else {
      if (!org.settings.allowManualCheckIn) {
        throw new AppError(
          403,
          'METHOD_DISABLED',
          'Manual self check-in is disabled. Use QR or GPS check-in.',
        );
      }
    }

    const sessionKey = targetSessionId ? `SESSION:${targetSessionId}` : `DAILY:${today}`;

    // Fast duplicate replay guard in cache (protects DB under burst concurrent double-taps)
    const replayKey = `checkin-guard:${auth.organizationId}:${auth.userId}:${sessionKey}`;
    const alreadyChecked = await getCache().get<boolean>(replayKey);
    if (alreadyChecked) {
      throw new AppError(409, 'DUPLICATE_CHECK_IN', 'Attendance has already been marked for this session/day');
    }

    const shift = user.employeeProfile?.shift;
    const evaluation = evaluateCheckInStatus(now, {
      workStartTime: shift?.startTime ?? org.settings.workStartTime,
      workEndTime: shift?.endTime ?? org.settings.workEndTime,
      gracePeriodMinutes: shift?.graceMinutes ?? org.settings.gracePeriodMinutes,
      lateThresholdMinutes: org.settings.lateThresholdMinutes,
      earlyDepartureMinutes: org.settings.earlyDepartureMinutes,
      halfDayThresholdMinutes: org.settings.halfDayThresholdMinutes,
      timezone: org.timezone,
    });

    let record;
    try {
      record = await prisma.$transaction(async (tx) => {
        const existing = await tx.attendanceRecord.findUnique({
          where: {
            organizationId_userId_sessionKey: {
              organizationId: auth.organizationId,
              userId: auth.userId,
              sessionKey,
            },
          },
        });

        if (existing) {
          throw new AppError(
            409,
            'DUPLICATE_CHECK_IN',
            'Attendance has already been recorded for this session/day',
          );
        }

        const created = await tx.attendanceRecord.create({
          data: {
            organizationId: auth.organizationId,
            userId: auth.userId,
            sessionId: targetSessionId,
            sessionKey,
            date: targetSession?.date ?? today,
            checkInTime: now,
            status: evaluation.status,
            lateMinutes: evaluation.lateMinutes,
            method: body.method as AttendanceMethod,
            checkInLat: body.latitude ?? null,
            checkInLng: body.longitude ?? null,
            qrTokenUsed: body.qrToken ? body.qrToken.slice(-20) : null,
            notes: body.notes ?? null,
            isVerified: true,
          },
        });

        await createNotification({
          organizationId: auth.organizationId,
          userId: auth.userId,
          userEmail: auth.email,
          type: evaluation.status === AttendanceStatus.LATE ? 'LATE_ARRIVAL' : 'ATTENDANCE_MARKED',
          title:
            evaluation.status === AttendanceStatus.LATE
              ? 'Late Check-In Recorded'
              : 'Check-In Recorded',
          message:
            evaluation.status === AttendanceStatus.LATE
              ? `Checked in for ${created.date} (${evaluation.lateMinutes} minutes late).`
              : `Checked in successfully for ${created.date}.`,
          tx,
        });

        return created;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        await getCache().set(replayKey, true, 120);
        throw new AppError(
          409,
          'DUPLICATE_CHECK_IN',
          'Attendance has already been recorded for this session/day',
        );
      }
      throw err;
    }

    await getCache().set(replayKey, true, 120);
    await invalidateOrgDashboardCache(auth.organizationId);
    res.status(201).json({ record });
  }),
);

// Check-out
portalRouter.post(
  '/attendance/check-out',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        sessionId: z.string().optional(),
      })
      .parse(req.body ?? {});

    const auth = req.auth!;
    const prisma = getPrisma();
    const [org, user] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: auth.organizationId },
        include: { settings: true },
      }),
      prisma.user.findUnique({
        where: { id: auth.userId },
        include: { employeeProfile: { include: { shift: true } } },
      }),
    ]);

    if (!org || !org.settings || !user) {
      throw new AppError(404, 'NOT_FOUND', 'Organization or user not found');
    }

    const now = new Date();
    const today = formatDateInTimezone(now, org.timezone);
    const sessionKey = body.sessionId ? `SESSION:${body.sessionId}` : `DAILY:${today}`;

    let record = await prisma.attendanceRecord.findUnique({
      where: {
        organizationId_userId_sessionKey: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          sessionKey,
        },
      },
    });

    if (!body.sessionId && (!record || record.checkOutTime)) {
      const openSessionRecord = await prisma.attendanceRecord.findFirst({
        where: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          date: today,
          checkInTime: { not: null },
          checkOutTime: null,
        },
        orderBy: { checkInTime: 'desc' },
      });
      if (openSessionRecord) {
        record = openSessionRecord;
      }
    }

    if (!record || !record.checkInTime) {
      throw new AppError(400, 'NOT_CHECKED_IN', 'No active check-in found for today/this session');
    }
    if (record.checkOutTime) {
      throw new AppError(409, 'ALREADY_CHECKED_OUT', 'You have already checked out for this session/day');
    }

    const shift = user.employeeProfile?.shift;
    const metrics = evaluateCheckOutMetrics(record.checkInTime, now, record.status, {
      workStartTime: shift?.startTime ?? org.settings.workStartTime,
      workEndTime: shift?.endTime ?? org.settings.workEndTime,
      gracePeriodMinutes: shift?.graceMinutes ?? org.settings.gracePeriodMinutes,
      lateThresholdMinutes: org.settings.lateThresholdMinutes,
      earlyDepartureMinutes: org.settings.earlyDepartureMinutes,
      halfDayThresholdMinutes: org.settings.halfDayThresholdMinutes,
      timezone: org.timezone,
    });

    const updated = await prisma.attendanceRecord.update({
      where: { id: record.id },
      data: {
        checkOutTime: now,
        workDurationMinutes: metrics.workDurationMinutes,
        earlyDepartureMinutes: metrics.earlyDepartureMinutes,
        status: metrics.status,
      },
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.json({ record: updated });
  }),
);

// Paginated attendance history for the logged-in user
portalRouter.get(
  '/attendance/history',
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));
    const startDate = typeof req.query.startDate === 'string' && req.query.startDate ? req.query.startDate : undefined;
    const endDate = typeof req.query.endDate === 'string' && req.query.endDate ? req.query.endDate : undefined;
    const status = typeof req.query.status === 'string' && req.query.status ? (req.query.status as AttendanceStatus) : undefined;

    const where: Prisma.AttendanceRecordWhereInput = {
      organizationId: auth.organizationId,
      userId: auth.userId,
      ...(status ? { status } : {}),
      ...(startDate || endDate
        ? {
            date: {
              ...(startDate ? { gte: startDate } : {}),
              ...(endDate ? { lte: endDate } : {}),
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
          session: { select: { id: true, title: true, subject: { select: { name: true, code: true } } } },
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

// Correction Requests (User cannot directly edit verified attendance!)
portalRouter.get(
  '/corrections',
  asyncHandler(async (req, res) => {
    const corrections = await getPrisma().attendanceCorrectionRequest.findMany({
      where: { organizationId: req.auth!.organizationId, userId: req.auth!.userId },
      include: {
        attendanceRecord: { select: { id: true, date: true, status: true, checkInTime: true, checkOutTime: true } },
        reviewedBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ corrections });
  }),
);

portalRouter.post(
  '/corrections',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        attendanceRecordId: z.string().optional(),
        targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        requestedCheckIn: z.string().datetime().optional(),
        requestedCheckOut: z.string().datetime().optional(),
        requestedStatus: z.nativeEnum(AttendanceStatus),
        reason: z.string().min(5).max(500),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();

    if (body.attendanceRecordId) {
      const rec = await prisma.attendanceRecord.findFirst({
        where: {
          id: body.attendanceRecordId,
          organizationId: auth.organizationId,
          userId: auth.userId,
        },
      });
      if (!rec) {
        throw new AppError(404, 'RECORD_NOT_FOUND', 'Attendance record not found for your account');
      }
    }

    const correction = await prisma.attendanceCorrectionRequest.create({
      data: {
        organizationId: auth.organizationId,
        attendanceRecordId: body.attendanceRecordId ?? null,
        userId: auth.userId,
        targetDate: body.targetDate,
        requestedCheckIn: body.requestedCheckIn ? new Date(body.requestedCheckIn) : null,
        requestedCheckOut: body.requestedCheckOut ? new Date(body.requestedCheckOut) : null,
        requestedStatus: body.requestedStatus,
        reason: body.reason,
      },
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.status(201).json({ correction });
  }),
);

// Leave Requests
portalRouter.get(
  '/leaves',
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const [leaves, balances] = await Promise.all([
      prisma.leaveRequest.findMany({
        where: { organizationId: auth.organizationId, userId: auth.userId },
        include: { reviewedBy: { select: { firstName: true, lastName: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.leaveBalance.findMany({
        where: {
          organizationId: auth.organizationId,
          userId: auth.userId,
          year: new Date().getUTCFullYear(),
        },
      }),
    ]);
    res.json({ leaves, balances });
  }),
);

portalRouter.post(
  '/leaves',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        leaveType: z.nativeEnum(LeaveType),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        reason: z.string().min(5).max(500),
      })
      .parse(req.body);

    if (body.endDate < body.startDate) {
      throw new AppError(400, 'INVALID_DATE_RANGE', 'End date must be on or after start date');
    }

    const start = new Date(`${body.startDate}T00:00:00Z`);
    const end = new Date(`${body.endDate}T00:00:00Z`);
    const totalDays = Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;

    const auth = req.auth!;
    const prisma = getPrisma();
    const leave = await prisma.leaveRequest.create({
      data: {
        organizationId: auth.organizationId,
        userId: auth.userId,
        leaveType: body.leaveType,
        startDate: body.startDate,
        endDate: body.endDate,
        totalDays,
        reason: body.reason,
      },
    });

    await createNotification({
      organizationId: auth.organizationId,
      userId: auth.userId,
      userEmail: auth.email,
      type: 'LEAVE_SUBMITTED',
      title: 'Leave Request Submitted',
      message: `Your ${body.leaveType} leave request (${body.startDate} to ${body.endDate}) is pending review.`,
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.status(201).json({ leave });
  }),
);

portalRouter.post(
  '/leaves/:id/cancel',
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const leave = await prisma.leaveRequest.findFirst({
      where: {
        id: String(req.params.id),
        organizationId: auth.organizationId,
        userId: auth.userId,
      },
    });
    if (!leave) throw new AppError(404, 'NOT_FOUND', 'Leave request not found');
    if (leave.status !== RequestStatus.PENDING) {
      throw new AppError(400, 'CANNOT_CANCEL', 'Only pending leave requests can be cancelled');
    }
    const updated = await prisma.leaveRequest.update({
      where: { id: leave.id },
      data: { status: RequestStatus.CANCELLED },
    });
    await invalidateOrgDashboardCache(auth.organizationId);
    res.json({ leave: updated });
  }),
);

// Notifications
portalRouter.get(
  '/notifications',
  asyncHandler(async (req, res) => {
    const notifications = await getPrisma().notification.findMany({
      where: { organizationId: req.auth!.organizationId, userId: req.auth!.userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ notifications });
  }),
);

portalRouter.post(
  '/notifications/:id/read',
  asyncHandler(async (req, res) => {
    const updated = await getPrisma().notification.updateMany({
      where: {
        id: String(req.params.id),
        organizationId: req.auth!.organizationId,
        userId: req.auth!.userId,
      },
      data: { isRead: true, readAt: new Date() },
    });
    res.json({ updated: updated.count });
  }),
);

portalRouter.post(
  '/notifications/read-all',
  asyncHandler(async (req, res) => {
    await getPrisma().notification.updateMany({
      where: {
        organizationId: req.auth!.organizationId,
        userId: req.auth!.userId,
        isRead: false,
      },
      data: { isRead: true, readAt: new Date() },
    });
    res.json({ ok: true });
  }),
);

// School/College Academics View (Students & Teachers)
portalRouter.get(
  '/academics',
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const isTeacher = auth.roles.some((r) => r.roleCode === 'TEACHER' || r.roleCode === 'PRINCIPAL' || r.roleCode === 'ORG_OWNER');

    const [orgSettings, enrollments, records] = await Promise.all([
      prisma.organizationSettings.findUnique({ where: { organizationId: auth.organizationId } }),
      prisma.enrollment.findMany({
        where: { organizationId: auth.organizationId, studentId: auth.userId },
        include: {
          academicClass: true,
          section: true,
          subject: { include: { teacher: { select: { firstName: true, lastName: true } } } },
        },
      }),
      prisma.attendanceRecord.findMany({
        where: { organizationId: auth.organizationId, userId: auth.userId },
        include: {
          session: {
            select: {
              id: true,
              classId: true,
              subjectId: true,
              academicClass: { select: { id: true, name: true } },
              subject: { select: { id: true, name: true, code: true } },
            },
          },
        },
      }),
    ]);

    const minPercent = orgSettings?.minAttendancePercent ?? 75;

    // Aggregate student subject-wise attendance
    const subjectStatsMap = new Map<
      string,
      { subjectId: string; name: string; code: string; total: number; present: number }
    >();
    for (const enr of enrollments) {
      if (enr.subject) {
        subjectStatsMap.set(enr.subject.id, {
          subjectId: enr.subject.id,
          name: enr.subject.name,
          code: enr.subject.code,
          total: 0,
          present: 0,
        });
      }
    }
    for (const r of records) {
      if (r.session?.subject) {
        const cur = subjectStatsMap.get(r.session.subject.id) ?? {
          subjectId: r.session.subject.id,
          name: r.session.subject.name,
          code: r.session.subject.code,
          total: 0,
          present: 0,
        };
        cur.total += 1;
        if (
          r.status === AttendanceStatus.PRESENT ||
          r.status === AttendanceStatus.LATE ||
          r.status === AttendanceStatus.HALF_DAY
        ) {
          cur.present += 1;
        }
        subjectStatsMap.set(r.session.subject.id, cur);
      }
    }

    const subjectAttendance = Array.from(subjectStatsMap.values()).map((s) => {
      const pct = s.total > 0 ? Math.round((s.present / s.total) * 1000) / 10 : 100;
      return { ...s, percentage: pct, shortageWarning: s.total > 0 && pct < minPercent };
    });

    // Teacher assigned classes & subjects
    let teachingAssignments: unknown = null;
    if (isTeacher) {
      const [sections, subjects, sessions] = await Promise.all([
        prisma.section.findMany({
          where: { organizationId: auth.organizationId, classTeacherId: auth.userId },
          include: {
            academicClass: true,
            enrollments: {
              include: {
                student: { select: { id: true, firstName: true, lastName: true, code: true, email: true } },
              },
            },
          },
        }),
        prisma.subject.findMany({
          where: { organizationId: auth.organizationId, teacherId: auth.userId },
          include: {
            academicClass: true,
            enrollments: {
              include: {
                student: { select: { id: true, firstName: true, lastName: true, code: true, email: true } },
              },
            },
          },
        }),
        prisma.attendanceSession.findMany({
          where: { organizationId: auth.organizationId, createdById: auth.userId },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
      ]);
      teachingAssignments = { sections, subjects, sessions };
    }

    res.json({
      minAttendancePercent: minPercent,
      enrollments,
      subjectAttendance,
      teachingAssignments,
    });
  }),
);

// Teacher class session creation & batch attendance marking
portalRouter.post(
  '/academics/mark-class',
  requireAnyPermission(PERMISSIONS.ATTENDANCE_MARK_SCOPE, PERMISSIONS.ATTENDANCE_MARK_ALL),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        title: z.string().min(2).max(120),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        classId: z.string().min(1),
        sectionId: z.string().optional(),
        subjectId: z.string().optional(),
        entries: z
          .array(
            z.object({
              studentId: z.string().min(1),
              status: z.nativeEnum(AttendanceStatus),
              notes: z.string().max(200).optional(),
            }),
          )
          .min(1),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();

    // Verify class belongs to teacher's organization
    const cls = await prisma.academicClass.findFirst({
      where: { id: body.classId, organizationId: auth.organizationId },
    });
    if (!cls) throw new AppError(404, 'CLASS_NOT_FOUND', 'Class not found in your organization');

    const result = await prisma.$transaction(async (tx) => {
      const existingSession = await tx.attendanceSession.findFirst({
        where: {
          organizationId: auth.organizationId,
          sessionType: SessionType.CLASS,
          date: body.date,
          classId: body.classId,
          sectionId: body.sectionId ?? null,
          subjectId: body.subjectId ?? null,
          status: SessionStatus.OPEN,
        },
      });

      const session =
        existingSession ??
        (await tx.attendanceSession.create({
          data: {
            organizationId: auth.organizationId,
            title: body.title,
            sessionType: SessionType.CLASS,
            date: body.date,
            classId: body.classId,
            sectionId: body.sectionId ?? null,
            subjectId: body.subjectId ?? null,
            qrSecret: crypto.randomBytes(24).toString('hex'),
            qrEnabled: true,
            createdById: auth.userId,
            startsAt: new Date(),
          },
        }));

      const sessionKey = `SESSION:${session.id}`;
      let markedCount = 0;

      for (const entry of body.entries) {
        const student = await tx.user.findFirst({
          where: { id: entry.studentId, organizationId: auth.organizationId },
          select: { id: true, email: true },
        });
        if (!student) continue;

        await tx.attendanceRecord.upsert({
          where: {
            organizationId_userId_sessionKey: {
              organizationId: auth.organizationId,
              userId: student.id,
              sessionKey,
            },
          },
          update: {
            status: entry.status,
            notes: entry.notes ?? null,
            markedById: auth.userId,
            method: AttendanceMethod.TEACHER_MARK,
          },
          create: {
            organizationId: auth.organizationId,
            userId: student.id,
            sessionId: session.id,
            sessionKey,
            date: body.date,
            checkInTime: new Date(),
            status: entry.status,
            notes: entry.notes ?? null,
            markedById: auth.userId,
            method: AttendanceMethod.TEACHER_MARK,
          },
        });
        markedCount += 1;
      }

      await writeAuditLog(
        {
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: 'TEACHER_CLASS_ATTENDANCE_MARKED',
          resourceType: 'AttendanceSession',
          resourceId: session.id,
          afterState: { classId: body.classId, markedCount },
        },
        tx,
      );

      return { session, markedCount };
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.status(201).json(result);
  }),
);

// Teacher quick rotating QR generator for a class session
portalRouter.get(
  '/academics/sessions/:sessionId/qr',
  requireAnyPermission(PERMISSIONS.SESSIONS_MANAGE, PERMISSIONS.ATTENDANCE_MARK_SCOPE),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const [session, settings] = await Promise.all([
      prisma.attendanceSession.findFirst({
        where: { id: String(req.params.sessionId), organizationId: auth.organizationId },
      }),
      prisma.organizationSettings.findUnique({ where: { organizationId: auth.organizationId } }),
    ]);
    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found');

    const rotation = settings?.qrRotationSeconds ?? 30;
    const { token, expiresAt } = generateSignedQrToken(
      auth.organizationId,
      session.id,
      session.qrSecret,
      rotation,
    );
    const qrDataUrl = await QRCode.toDataURL(token, { width: 260, margin: 2 });
    res.json({ sessionId: session.id, token, qrDataUrl, expiresAt, rotationSeconds: rotation });
  }),
);

// Scoped Manager / Teacher Team View
portalRouter.get(
  '/team',
  requireAnyPermission(
    PERMISSIONS.ATTENDANCE_READ_SCOPE,
    PERMISSIONS.ATTENDANCE_READ_ALL,
    PERMISSIONS.LEAVE_APPROVE_SCOPE,
    PERMISSIONS.LEAVE_APPROVE_ALL,
  ),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const today = formatDateInTimezone(new Date(), 'UTC');

    const memberWhere: Prisma.UserWhereInput = {
      organizationId: auth.organizationId,
      id: { not: auth.userId },
      ...(auth.permissions.has(PERMISSIONS.ATTENDANCE_READ_ALL)
        ? {}
        : auth.departmentId
          ? { departmentId: auth.departmentId }
          : { employeeProfile: { managerId: auth.userId } }),
    };

    const members = await prisma.user.findMany({
      where: memberWhere,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        code: true,
        department: { select: { name: true } },
        attendanceRecords: {
          where: { date: today },
          take: 1,
        },
      },
      take: 100,
    });

    const memberIds = members.map((m) => m.id);
    const [pendingCorrections, pendingLeaves] = await Promise.all([
      prisma.attendanceCorrectionRequest.findMany({
        where: {
          organizationId: auth.organizationId,
          userId: { in: memberIds },
          status: RequestStatus.PENDING,
        },
        include: { user: { select: { firstName: true, lastName: true, code: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.leaveRequest.findMany({
        where: {
          organizationId: auth.organizationId,
          userId: { in: memberIds },
          status: RequestStatus.PENDING,
        },
        include: { user: { select: { firstName: true, lastName: true, code: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    res.json({ members, pendingCorrections, pendingLeaves });
  }),
);

// Scoped Manager / Teacher approve or reject team correction request
portalRouter.post(
  '/team/corrections/:id/review',
  requireAnyPermission(
    PERMISSIONS.CORRECTIONS_REVIEW_SCOPE,
    PERMISSIONS.CORRECTIONS_REVIEW_ALL,
  ),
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
      include: { user: { select: { id: true, email: true, departmentId: true } } },
    });
    if (!request) throw new AppError(404, 'NOT_FOUND', 'Correction request not found');
    if (request.status !== RequestStatus.PENDING) {
      throw new AppError(400, 'ALREADY_REVIEWED', 'Correction request has already been reviewed');
    }

    if (
      !auth.permissions.has(PERMISSIONS.CORRECTIONS_REVIEW_ALL) &&
      auth.departmentId &&
      request.user.departmentId !== auth.departmentId
    ) {
      throw new AppError(403, 'FORBIDDEN', 'You can only review correction requests within your department');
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

      if (body.decision === 'APPROVED' && request.attendanceRecordId) {
        await tx.attendanceRecord.update({
          where: { id: request.attendanceRecordId },
          data: {
            status: request.requestedStatus,
            ...(request.requestedCheckIn ? { checkInTime: request.requestedCheckIn } : {}),
            ...(request.requestedCheckOut ? { checkOutTime: request.requestedCheckOut } : {}),
            markedById: auth.userId,
          },
        });
      }

      await writeAuditLog(
        {
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: `TEAM_CORRECTION_${body.decision}`,
          resourceType: 'AttendanceCorrectionRequest',
          resourceId: request.id,
          reason: body.reviewNote,
        },
        tx,
      );

      await createNotification({
        organizationId: auth.organizationId,
        userId: request.userId,
        userEmail: request.user.email,
        type: 'CORRECTION_REVIEWED',
        title: `Correction ${body.decision}`,
        message: `Your correction request for ${request.targetDate} was ${body.decision.toLowerCase()}.`,
        tx,
      });

      return reviewed;
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.json({ correction: updated });
  }),
);

// Scoped Manager / Teacher approve or reject team leave request
portalRouter.post(
  '/team/leaves/:id/review',
  requireAnyPermission(PERMISSIONS.LEAVE_APPROVE_SCOPE, PERMISSIONS.LEAVE_APPROVE_ALL),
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
      include: { user: { select: { id: true, email: true, departmentId: true } } },
    });
    if (!leave) throw new AppError(404, 'NOT_FOUND', 'Leave request not found');
    if (leave.status !== RequestStatus.PENDING) {
      throw new AppError(400, 'ALREADY_REVIEWED', 'Leave request has already been reviewed');
    }

    if (
      !auth.permissions.has(PERMISSIONS.LEAVE_APPROVE_ALL) &&
      auth.departmentId &&
      leave.user.departmentId !== auth.departmentId
    ) {
      throw new AppError(403, 'FORBIDDEN', 'You can only review leave requests within your department');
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
      }

      await writeAuditLog(
        {
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: `TEAM_LEAVE_${body.decision}`,
          resourceType: 'LeaveRequest',
          resourceId: leave.id,
          reason: body.reviewNote,
        },
        tx,
      );

      await createNotification({
        organizationId: auth.organizationId,
        userId: leave.userId,
        userEmail: leave.user.email,
        type: 'LEAVE_REVIEWED',
        title: `Leave Request ${body.decision}`,
        message: `Your leave request (${leave.startDate} to ${leave.endDate}) was ${body.decision.toLowerCase()}.`,
        tx,
      });

      return reviewed;
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.json({ leave: updated });
  }),
);

// Update own profile
portalRouter.patch(
  '/profile',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        firstName: z.string().min(1).max(60).optional(),
        lastName: z.string().min(1).max(60).optional(),
        phone: z.string().max(40).nullable().optional(),
      })
      .parse(req.body);

    const updated = await getPrisma().user.update({
      where: { id: req.auth!.userId },
      data: body,
      select: { id: true, firstName: true, lastName: true, email: true, phone: true },
    });
    res.json({ user: updated });
  }),
);

// Change password
portalRouter.post(
  '/change-password',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(8).max(128),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user || !(await verifyPassword(body.currentPassword, user.passwordHash))) {
      throw new AppError(401, 'INVALID_PASSWORD', 'Current password is incorrect');
    }

    const passwordHash = await hashPassword(body.newPassword);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });
    res.json({ message: 'Password updated successfully' });
  }),
);
