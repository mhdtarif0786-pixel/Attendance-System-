import { Router } from 'express';
import { InvitationStatus, OrganizationType, ScopeType } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { invalidateOrgDashboardCache } from '../infrastructure/cache.js';
import {
  authenticateRequest,
  requireAdminPortal,
  requireCsrf,
  requireMfaCompleted,
  requirePermission,
} from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { generateOpaqueToken, sha256Hex } from '../security/crypto.js';
import { PERMISSIONS } from '../security/rbac.js';
import { writeAuditLog } from '../services/auditService.js';
import { createNotification, enqueueStandaloneEmail } from '../services/notificationService.js';

export const adminOrgRouter = Router();

adminOrgRouter.use(authenticateRequest, requireMfaCompleted, requireCsrf, requireAdminPortal);

// Get organization details & settings
adminOrgRouter.get(
  '/organization',
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const org = await prisma.organization.findUnique({
      where: { id: auth.organizationId },
      include: { settings: true },
    });
    if (!org) throw new AppError(404, 'ORG_NOT_FOUND', 'Organization not found');
    res.json({ organization: org });
  }),
);

// Update organization profile
adminOrgRouter.patch(
  '/organization',
  requirePermission(PERMISSIONS.ORG_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(2).max(120).optional(),
        type: z.nativeEnum(OrganizationType).optional(),
        logoUrl: z.string().max(500).nullable().optional(),
        address: z.string().max(300).nullable().optional(),
        phone: z.string().max(40).nullable().optional(),
        email: z.string().email().nullable().optional(),
        timezone: z.string().min(2).max(60).optional(),
        subscriptionPlan: z.string().max(50).optional(),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();
    const before = await prisma.organization.findUnique({ where: { id: auth.organizationId } });
    const updated = await prisma.organization.update({
      where: { id: auth.organizationId },
      data: body,
      include: { settings: true },
    });

    await writeAuditLog({
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      action: 'ORGANIZATION_UPDATED',
      resourceType: 'Organization',
      resourceId: auth.organizationId,
      beforeState: before,
      afterState: updated,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.json({ organization: updated });
  }),
);

// Update attendance & organization settings
adminOrgRouter.patch(
  '/organization/settings',
  requirePermission(PERMISSIONS.ORG_SETTINGS_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
        workStartTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        workEndTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        gracePeriodMinutes: z.number().int().min(0).max(120).optional(),
        lateThresholdMinutes: z.number().int().min(0).max(240).optional(),
        earlyDepartureMinutes: z.number().int().min(0).max(240).optional(),
        halfDayThresholdMinutes: z.number().int().min(30).max(600).optional(),
        minAttendancePercent: z.number().min(0).max(100).optional(),
        allowManualCheckIn: z.boolean().optional(),
        allowQrCheckIn: z.boolean().optional(),
        allowGpsCheckIn: z.boolean().optional(),
        allowAdminMarking: z.boolean().optional(),
        geofenceLat: z.number().min(-90).max(90).nullable().optional(),
        geofenceLng: z.number().min(-180).max(180).nullable().optional(),
        geofenceRadiusMeters: z.number().int().min(10).max(50_000).optional(),
        qrRotationSeconds: z.number().int().min(10).max(300).optional(),
        requireMfaForAdmins: z.boolean().optional(),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();
    const before = await prisma.organizationSettings.findUnique({
      where: { organizationId: auth.organizationId },
    });

    const settings = await prisma.organizationSettings.update({
      where: { organizationId: auth.organizationId },
      data: body,
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    await writeAuditLog({
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      action: 'ORG_SETTINGS_UPDATED',
      resourceType: 'OrganizationSettings',
      resourceId: settings.id,
      beforeState: before,
      afterState: settings,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.json({ settings });
  }),
);

// Structure overview (branches, departments, classes, sections, subjects, shifts)
adminOrgRouter.get(
  '/structure',
  asyncHandler(async (req, res) => {
    const orgId = req.auth!.organizationId;
    const prisma = getPrisma();

    const [branches, departments, classes, sections, subjects, shifts] = await Promise.all([
      prisma.branch.findMany({ where: { organizationId: orgId }, orderBy: { name: 'asc' } }),
      prisma.department.findMany({
        where: { organizationId: orgId },
        include: { branch: { select: { id: true, name: true } }, manager: { select: { id: true, firstName: true, lastName: true, email: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.academicClass.findMany({
        where: { organizationId: orgId },
        include: { department: { select: { id: true, name: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.section.findMany({
        where: { organizationId: orgId },
        include: {
          academicClass: { select: { id: true, name: true } },
          classTeacher: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.subject.findMany({
        where: { organizationId: orgId },
        include: {
          academicClass: { select: { id: true, name: true } },
          teacher: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.shift.findMany({ where: { organizationId: orgId }, orderBy: { name: 'asc' } }),
    ]);

    res.json({ branches, departments, classes, sections, subjects, shifts });
  }),
);

// Create Branch
adminOrgRouter.post(
  '/branches',
  requirePermission(PERMISSIONS.ORG_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(2).max(100),
        code: z.string().min(1).max(30),
        address: z.string().max(250).optional(),
        geofenceLat: z.number().min(-90).max(90).optional(),
        geofenceLng: z.number().min(-180).max(180).optional(),
        geofenceRadiusMeters: z.number().int().min(10).max(50_000).optional(),
      })
      .parse(req.body);

    const branch = await getPrisma().branch.create({
      data: { ...body, organizationId: req.auth!.organizationId, code: body.code.toUpperCase() },
    });
    res.status(201).json({ branch });
  }),
);

// Create Department
adminOrgRouter.post(
  '/departments',
  requirePermission(PERMISSIONS.ORG_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(2).max(100),
        code: z.string().min(1).max(30),
        branchId: z.string().optional(),
        managerId: z.string().optional(),
      })
      .parse(req.body);

    const orgId = req.auth!.organizationId;
    const prisma = getPrisma();
    if (body.branchId) {
      const branch = await prisma.branch.findFirst({ where: { id: body.branchId, organizationId: orgId } });
      if (!branch) throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found');
    }

    const department = await prisma.department.create({
      data: {
        organizationId: orgId,
        name: body.name,
        code: body.code.toUpperCase(),
        branchId: body.branchId || null,
        managerId: body.managerId || null,
      },
    });
    res.status(201).json({ department });
  }),
);

// Create AcademicClass
adminOrgRouter.post(
  '/classes',
  requirePermission(PERMISSIONS.ORG_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(1).max(100),
        code: z.string().min(1).max(30),
        departmentId: z.string().optional(),
        academicYear: z.string().max(20).optional(),
      })
      .parse(req.body);

    const academicClass = await getPrisma().academicClass.create({
      data: {
        organizationId: req.auth!.organizationId,
        name: body.name,
        code: body.code.toUpperCase(),
        departmentId: body.departmentId || null,
        academicYear: body.academicYear ?? '2026-2027',
      },
    });
    res.status(201).json({ academicClass });
  }),
);

// Create Section
adminOrgRouter.post(
  '/sections',
  requirePermission(PERMISSIONS.ORG_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        classId: z.string().min(1),
        name: z.string().min(1).max(60),
        capacity: z.number().int().positive().optional(),
        classTeacherId: z.string().optional(),
      })
      .parse(req.body);

    const orgId = req.auth!.organizationId;
    const prisma = getPrisma();
    const cls = await prisma.academicClass.findFirst({ where: { id: body.classId, organizationId: orgId } });
    if (!cls) throw new AppError(404, 'CLASS_NOT_FOUND', 'Class not found');

    const section = await prisma.section.create({
      data: {
        organizationId: orgId,
        classId: body.classId,
        name: body.name,
        capacity: body.capacity ?? null,
        classTeacherId: body.classTeacherId || null,
      },
    });
    res.status(201).json({ section });
  }),
);

// Create Subject
adminOrgRouter.post(
  '/subjects',
  requirePermission(PERMISSIONS.ORG_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(1).max(100),
        code: z.string().min(1).max(30),
        departmentId: z.string().optional(),
        classId: z.string().optional(),
        teacherId: z.string().optional(),
      })
      .parse(req.body);

    const subject = await getPrisma().subject.create({
      data: {
        organizationId: req.auth!.organizationId,
        name: body.name,
        code: body.code.toUpperCase(),
        departmentId: body.departmentId || null,
        classId: body.classId || null,
        teacherId: body.teacherId || null,
      },
    });
    res.status(201).json({ subject });
  }),
);

// Create Shift
adminOrgRouter.post(
  '/shifts',
  requirePermission(PERMISSIONS.ORG_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(1).max(80),
        startTime: z.string().regex(/^\d{2}:\d{2}$/),
        endTime: z.string().regex(/^\d{2}:\d{2}$/),
        graceMinutes: z.number().int().min(0).max(120).optional(),
        workingDays: z.array(z.number().int().min(0).max(6)).optional(),
      })
      .parse(req.body);

    const shift = await getPrisma().shift.create({
      data: {
        organizationId: req.auth!.organizationId,
        name: body.name,
        startTime: body.startTime,
        endTime: body.endTime,
        graceMinutes: body.graceMinutes ?? 10,
        workingDays: body.workingDays ?? [1, 2, 3, 4, 5],
      },
    });
    res.status(201).json({ shift });
  }),
);

// Roles & Permission Matrix
adminOrgRouter.get(
  '/roles',
  asyncHandler(async (req, res) => {
    const prisma = getPrisma();
    const roles = await prisma.role.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: {
        rolePermissions: { include: { permission: true } },
        _count: { select: { userRoles: true } },
      },
      orderBy: { name: 'asc' },
    });
    const permissions = await prisma.permission.findMany({ orderBy: { code: 'asc' } });
    res.json({ roles, permissions });
  }),
);

// Invitations
adminOrgRouter.get(
  '/invitations',
  requirePermission(PERMISSIONS.INVITATIONS_MANAGE),
  asyncHandler(async (req, res) => {
    const invitations = await getPrisma().invitation.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: {
        role: { select: { id: true, code: true, name: true } },
        invitedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ invitations });
  }),
);

adminOrgRouter.post(
  '/invitations',
  requirePermission(PERMISSIONS.INVITATIONS_MANAGE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        email: z.string().email(),
        roleCode: z.string().min(2),
        scopeType: z.nativeEnum(ScopeType).optional(),
        scopeId: z.string().optional(),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();
    const role = await prisma.role.findUnique({
      where: { organizationId_code: { organizationId: auth.organizationId, code: body.roleCode } },
    });
    if (!role) throw new AppError(404, 'ROLE_NOT_FOUND', 'Role not found in organization');

    // Only ORG_OWNER or SUPER_ADMIN can invite ORG_OWNER or SUPER_ADMIN
    if (
      (role.code === 'ORG_OWNER' || role.code === 'SUPER_ADMIN') &&
      !auth.roles.some((r) => r.roleCode === 'ORG_OWNER' || r.roleCode === 'SUPER_ADMIN')
    ) {
      throw new AppError(403, 'FORBIDDEN', 'Only an Organization Owner or Super Admin can invite top-level administrators');
    }

    const rawToken = generateOpaqueToken();
    const invite = await prisma.invitation.create({
      data: {
        organizationId: auth.organizationId,
        email: body.email.trim().toLowerCase(),
        roleId: role.id,
        scopeType: body.scopeType ?? ScopeType.ORG,
        scopeId: body.scopeId ?? null,
        tokenHash: sha256Hex(rawToken),
        invitedById: auth.userId,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
      include: { role: { select: { code: true, name: true } } },
    });

    enqueueStandaloneEmail(
      auth.organizationId,
      invite.email,
      `Invitation to join AttendPulse as ${role.name}`,
      `You have been invited to join as ${role.name}. Accept link: /auth/invite/${rawToken}`,
    );

    await writeAuditLog({
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      action: 'INVITATION_SENT',
      resourceType: 'Invitation',
      resourceId: invite.id,
      afterState: { email: invite.email, role: role.code },
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.status(201).json({
      invitation: invite,
      inviteUrl: `/auth/invite/${rawToken}`,
      token: rawToken,
    });
  }),
);

adminOrgRouter.post(
  '/invitations/:id/revoke',
  requirePermission(PERMISSIONS.INVITATIONS_MANAGE),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const invite = await prisma.invitation.findFirst({
      where: { id: String(req.params.id), organizationId: auth.organizationId },
    });
    if (!invite) throw new AppError(404, 'NOT_FOUND', 'Invitation not found');

    const updated = await prisma.invitation.update({
      where: { id: invite.id },
      data: { status: InvitationStatus.REVOKED },
    });
    res.json({ invitation: updated });
  }),
);

// Enrollments (link students to class/section/subject)
adminOrgRouter.post(
  '/enrollments',
  requirePermission(PERMISSIONS.USERS_UPDATE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        studentId: z.string().min(1),
        classId: z.string().min(1),
        sectionId: z.string().optional(),
        subjectId: z.string().optional(),
        academicYear: z.string().optional(),
      })
      .parse(req.body);

    const orgId = req.auth!.organizationId;
    const prisma = getPrisma();
    const [student, cls] = await Promise.all([
      prisma.user.findFirst({ where: { id: body.studentId, organizationId: orgId } }),
      prisma.academicClass.findFirst({ where: { id: body.classId, organizationId: orgId } }),
    ]);
    if (!student || !cls) {
      throw new AppError(404, 'NOT_FOUND', 'Student or class not found in organization');
    }

    const enrollment = await prisma.enrollment.create({
      data: {
        organizationId: orgId,
        studentId: body.studentId,
        classId: body.classId,
        sectionId: body.sectionId || null,
        subjectId: body.subjectId || null,
        academicYear: body.academicYear ?? cls.academicYear,
      },
    });
    res.status(201).json({ enrollment });
  }),
);

// Audit Logs
adminOrgRouter.get(
  '/audit-logs',
  requirePermission(PERMISSIONS.AUDIT_LOGS_READ),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 25)));
    const resourceType = typeof req.query.resourceType === 'string' ? req.query.resourceType : undefined;

    const where = {
      organizationId: req.auth!.organizationId,
      ...(resourceType ? { resourceType } : {}),
    };

    const prisma = getPrisma();
    const [total, logs] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        include: {
          actor: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    res.json({
      logs,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  }),
);

// Broadcast Announcement
adminOrgRouter.post(
  '/announcements',
  requirePermission(PERMISSIONS.ANNOUNCEMENTS_SEND),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        title: z.string().min(2).max(120),
        message: z.string().min(2).max(2000),
        departmentId: z.string().optional(),
        sendEmail: z.boolean().optional(),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();
    const users = await prisma.user.findMany({
      where: {
        organizationId: auth.organizationId,
        status: 'ACTIVE',
        ...(body.departmentId ? { departmentId: body.departmentId } : {}),
      },
      select: { id: true, email: true },
    });

    await Promise.all(
      users.map((u) =>
        createNotification({
          organizationId: auth.organizationId,
          userId: u.id,
          userEmail: u.email,
          type: 'ANNOUNCEMENT',
          title: body.title,
          message: body.message,
          sendEmail: Boolean(body.sendEmail),
        }),
      ),
    );

    await writeAuditLog({
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      action: 'ANNOUNCEMENT_BROADCAST',
      resourceType: 'Notification',
      afterState: { title: body.title, recipientCount: users.length },
    });

    res.status(201).json({ sentCount: users.length });
  }),
);
