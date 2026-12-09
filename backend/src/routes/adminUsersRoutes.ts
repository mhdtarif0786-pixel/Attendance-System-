import { Router } from 'express';
import { Prisma, ScopeType, UserStatus } from '@prisma/client';
import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { getCache, invalidateOrgDashboardCache } from '../infrastructure/cache.js';
import { DuplicateGuardSet, HashIndex } from '../infrastructure/dsa.js';
import { jobQueue } from '../infrastructure/queue.js';
import {
  authenticateRequest,
  requireAdminPortal,
  requireCsrf,
  requireMfaCompleted,
  requirePermission,
} from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { generateOpaqueToken, hashPassword, sha256Hex } from '../security/crypto.js';
import { PERMISSIONS } from '../security/rbac.js';
import { writeAuditLog } from '../services/auditService.js';
import { enqueueStandaloneEmail } from '../services/notificationService.js';
import { provisionDefaultLeaveBalances } from '../services/orgBootstrapService.js';

export const adminUsersRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

interface BulkImportRow {
  firstName: string;
  lastName: string;
  email: string;
  roleCode?: string;
  code?: string;
  phone?: string;
  departmentCode?: string;
  classCode?: string;
}

interface BulkImportJobPayload {
  organizationId: string;
  actorUserId: string;
  rows: BulkImportRow[];
  defaultPassword: string;
}

interface BulkImportJobResult {
  totalRows: number;
  createdCount: number;
  skippedCount: number;
  errors: Array<{ row: number; email: string; reason: string }>;
}

export function registerBulkImportHandler(): void {
  jobQueue.registerHandler<BulkImportJobPayload, BulkImportJobResult>(
    'BULK_USER_IMPORT',
    async (payload) => {
      const prisma = getPrisma();
      const org = await prisma.organization.findUnique({ where: { id: payload.organizationId } });
      if (!org) throw new Error('Organization not found');

      // O(1) Hash Map lookups for existing users, roles, departments, and classes
      const [existingUsers, roles, departments, classes] = await Promise.all([
        prisma.user.findMany({
          where: { organizationId: payload.organizationId },
          select: { email: true, code: true },
        }),
        prisma.role.findMany({ where: { organizationId: payload.organizationId } }),
        prisma.department.findMany({ where: { organizationId: payload.organizationId } }),
        prisma.academicClass.findMany({ where: { organizationId: payload.organizationId } }),
      ]);

      const emailGuard = new DuplicateGuardSet<string>();
      const codeGuard = new DuplicateGuardSet<string>();
      for (const u of existingUsers) {
        emailGuard.tryAdd(u.email.toLowerCase());
        if (u.code) codeGuard.tryAdd(u.code.toUpperCase());
      }

      const roleIndex = new HashIndex<string, string>(roles.map((r) => [r.code.toUpperCase(), r.id]));
      const deptIndex = new HashIndex<string, string>(
        departments.map((d) => [d.code.toUpperCase(), d.id]),
      );
      const classIndex = new HashIndex<string, string>(
        classes.map((c) => [c.code.toUpperCase(), c.id]),
      );

      const defaultPasswordHash = await hashPassword(payload.defaultPassword);
      const fallbackRoleCode = org.type === 'COMPANY' ? 'EMPLOYEE' : 'STUDENT';

      let createdCount = 0;
      const errors: Array<{ row: number; email: string; reason: string }> = [];

      for (let i = 0; i < payload.rows.length; i++) {
        const row = payload.rows[i];
        const rowNum = i + 2;
        const email = (row.email ?? '').trim().toLowerCase();
        if (!email || !email.includes('@')) {
          errors.push({ row: rowNum, email, reason: 'Invalid email address' });
          continue;
        }
        if (!row.firstName?.trim() || !row.lastName?.trim()) {
          errors.push({ row: rowNum, email, reason: 'First name and last name are required' });
          continue;
        }
        if (!emailGuard.tryAdd(email)) {
          errors.push({ row: rowNum, email, reason: 'Duplicate email in organization or import file' });
          continue;
        }
        const normalizedCode = row.code?.trim().toUpperCase() || null;
        if (normalizedCode && !codeGuard.tryAdd(normalizedCode)) {
          errors.push({ row: rowNum, email, reason: `Duplicate user code: ${normalizedCode}` });
          continue;
        }

        const requestedRole = (row.roleCode?.trim() || fallbackRoleCode).toUpperCase();
        const roleId = roleIndex.get(requestedRole);
        if (!roleId) {
          errors.push({ row: rowNum, email, reason: `Unknown roleCode: ${requestedRole}` });
          continue;
        }

        const deptId = row.departmentCode
          ? deptIndex.get(row.departmentCode.trim().toUpperCase()) ?? null
          : null;
        const classId = row.classCode
          ? classIndex.get(row.classCode.trim().toUpperCase()) ?? null
          : null;

        await prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              organizationId: payload.organizationId,
              email,
              passwordHash: defaultPasswordHash,
              firstName: row.firstName.trim(),
              lastName: row.lastName.trim(),
              phone: row.phone?.trim() || null,
              code: normalizedCode,
              departmentId: deptId,
              status: UserStatus.ACTIVE,
              emailVerified: false,
            },
          });

          await tx.userRole.create({
            data: {
              organizationId: payload.organizationId,
              userId: user.id,
              roleId,
              scopeType: ScopeType.ORG,
            },
          });

          if (requestedRole === 'STUDENT') {
            await tx.studentProfile.create({
              data: {
                organizationId: payload.organizationId,
                userId: user.id,
                rollNumber: normalizedCode,
              },
            });
            if (classId) {
              await tx.enrollment.create({
                data: {
                  organizationId: payload.organizationId,
                  studentId: user.id,
                  classId,
                },
              });
            }
          } else if (requestedRole === 'TEACHER') {
            await tx.teacherProfile.create({
              data: {
                organizationId: payload.organizationId,
                userId: user.id,
                employeeCode: normalizedCode,
              },
            });
          } else {
            await tx.employeeProfile.create({
              data: {
                organizationId: payload.organizationId,
                userId: user.id,
                employeeCode: normalizedCode,
              },
            });
          }

          await provisionDefaultLeaveBalances(payload.organizationId, user.id, org.type, tx);
        });

        createdCount += 1;
      }

      await invalidateOrgDashboardCache(payload.organizationId);
      await writeAuditLog({
        organizationId: payload.organizationId,
        actorUserId: payload.actorUserId,
        action: 'USERS_BULK_IMPORTED',
        resourceType: 'User',
        afterState: {
          totalRows: payload.rows.length,
          createdCount,
          skippedCount: errors.length,
        },
      });

      return {
        totalRows: payload.rows.length,
        createdCount,
        skippedCount: errors.length,
        errors,
      };
    },
  );
}

adminUsersRouter.use(authenticateRequest, requireMfaCompleted, requireCsrf, requireAdminPortal);

// Paginated user list with search & filters
adminUsersRouter.get(
  '/',
  requirePermission(PERMISSIONS.USERS_READ),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const roleCode = typeof req.query.roleCode === 'string' ? req.query.roleCode : undefined;
    const departmentId =
      typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined;
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;

    const where: Prisma.UserWhereInput = {
      organizationId: auth.organizationId,
      ...(status ? { status: status as UserStatus } : {}),
      ...(departmentId ? { departmentId } : {}),
      ...(branchId ? { branchId } : {}),
      ...(roleCode
        ? {
            userRoles: {
              some: {
                role: { code: roleCode },
              },
            },
          }
        : {}),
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
    };

    const prisma = getPrisma();
    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          code: true,
          status: true,
          emailVerified: true,
          mfaEnabled: true,
          departmentId: true,
          branchId: true,
          lastLoginAt: true,
          createdAt: true,
          department: { select: { id: true, name: true, code: true } },
          branch: { select: { id: true, name: true, code: true } },
          userRoles: {
            select: {
              id: true,
              scopeType: true,
              scopeId: true,
              role: { select: { id: true, code: true, name: true, isAdminPortalRole: true } },
            },
          },
          studentProfile: true,
          teacherProfile: true,
          employeeProfile: {
            include: { shift: { select: { id: true, name: true, startTime: true, endTime: true } } },
          },
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    res.json({
      users,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  }),
);

// Create individual user
adminUsersRouter.post(
  '/',
  requirePermission(PERMISSIONS.USERS_CREATE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        firstName: z.string().min(1).max(60),
        lastName: z.string().min(1).max(60),
        email: z.string().email(),
        password: z.string().min(8).max(128).optional(),
        phone: z.string().max(40).optional(),
        code: z.string().max(40).optional(),
        roleCode: z.string().min(2),
        departmentId: z.string().optional(),
        branchId: z.string().optional(),
        classId: z.string().optional(),
        sectionId: z.string().optional(),
        shiftId: z.string().optional(),
        jobTitle: z.string().max(80).optional(),
        teamName: z.string().max(80).optional(),
        rollNumber: z.string().max(40).optional(),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();

    const [org, role] = await Promise.all([
      prisma.organization.findUnique({ where: { id: auth.organizationId } }),
      prisma.role.findUnique({
        where: {
          organizationId_code: { organizationId: auth.organizationId, code: body.roleCode.toUpperCase() },
        },
      }),
    ]);

    if (!org || !role) {
      throw new AppError(400, 'INVALID_ROLE', 'Invalid organization or role');
    }

    const passwordHash = await hashPassword(body.password ?? 'Welcome@1234');
    const emailNormalized = body.email.trim().toLowerCase();

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          organizationId: auth.organizationId,
          email: emailNormalized,
          passwordHash,
          firstName: body.firstName.trim(),
          lastName: body.lastName.trim(),
          phone: body.phone || null,
          code: body.code?.trim().toUpperCase() || null,
          departmentId: body.departmentId || null,
          branchId: body.branchId || null,
          status: UserStatus.ACTIVE,
          emailVerified: true,
        },
      });

      await tx.userRole.create({
        data: {
          organizationId: auth.organizationId,
          userId: created.id,
          roleId: role.id,
          scopeType: ScopeType.ORG,
        },
      });

      if (role.code === 'STUDENT') {
        await tx.studentProfile.create({
          data: {
            organizationId: auth.organizationId,
            userId: created.id,
            rollNumber: body.rollNumber ?? body.code ?? null,
          },
        });
        if (body.classId) {
          await tx.enrollment.create({
            data: {
              organizationId: auth.organizationId,
              studentId: created.id,
              classId: body.classId,
              sectionId: body.sectionId || null,
            },
          });
        }
      } else if (role.code === 'TEACHER') {
        await tx.teacherProfile.create({
          data: {
            organizationId: auth.organizationId,
            userId: created.id,
            employeeCode: body.code || null,
          },
        });
      } else {
        await tx.employeeProfile.create({
          data: {
            organizationId: auth.organizationId,
            userId: created.id,
            employeeCode: body.code || null,
            jobTitle: body.jobTitle || null,
            teamName: body.teamName || null,
            shiftId: body.shiftId || null,
          },
        });
      }

      await provisionDefaultLeaveBalances(auth.organizationId, created.id, org.type, tx);
      await writeAuditLog(
        {
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: 'USER_CREATED',
          resourceType: 'User',
          resourceId: created.id,
          afterState: { email: created.email, role: role.code },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
        tx,
      );

      return created;
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        code: user.code,
        status: user.status,
      },
    });
  }),
);

// Export users (CSV or Excel)
adminUsersRouter.get(
  '/export',
  requirePermission(PERMISSIONS.USERS_IMPORT_EXPORT),
  asyncHandler(async (req, res) => {
    const format = String(req.query.format ?? 'csv').toLowerCase();
    const users = await getPrisma().user.findMany({
      where: { organizationId: req.auth!.organizationId },
      select: {
        code: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        status: true,
        department: { select: { name: true } },
        branch: { select: { name: true } },
        userRoles: { select: { role: { select: { code: true } } } },
        createdAt: true,
      },
      orderBy: [{ firstName: 'asc' }],
    });

    if (format === 'xlsx') {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Users');
      sheet.columns = [
        { header: 'Code', key: 'code', width: 16 },
        { header: 'First Name', key: 'firstName', width: 18 },
        { header: 'Last Name', key: 'lastName', width: 18 },
        { header: 'Email', key: 'email', width: 30 },
        { header: 'Phone', key: 'phone', width: 18 },
        { header: 'Roles', key: 'roles', width: 22 },
        { header: 'Department', key: 'department', width: 22 },
        { header: 'Branch', key: 'branch', width: 20 },
        { header: 'Status', key: 'status', width: 14 },
      ];
      for (const u of users) {
        sheet.addRow({
          code: u.code ?? '',
          firstName: u.firstName,
          lastName: u.lastName,
          email: u.email,
          phone: u.phone ?? '',
          roles: u.userRoles.map((r) => r.role.code).join(', '),
          department: u.department?.name ?? '',
          branch: u.branch?.name ?? '',
          status: u.status,
        });
      }
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', 'attachment; filename="users-export.xlsx"');
      const buffer = await workbook.xlsx.writeBuffer();
      res.send(Buffer.from(buffer));
      return;
    }

    const header = 'Code,First Name,Last Name,Email,Phone,Roles,Department,Branch,Status\n';
    const lines = users.map((u) =>
      [
        u.code ?? '',
        u.firstName,
        u.lastName,
        u.email,
        u.phone ?? '',
        u.userRoles.map((r) => r.role.code).join(';'),
        u.department?.name ?? '',
        u.branch?.name ?? '',
        u.status,
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(','),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="users-export.csv"');
    res.send(header + lines.join('\n'));
  }),
);

// Bulk import users via CSV or XLSX (enqueued to BackgroundJobManager)
adminUsersRouter.post(
  '/import',
  requirePermission(PERMISSIONS.USERS_IMPORT_EXPORT),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw new AppError(400, 'FILE_REQUIRED', 'Upload a CSV or Excel (.xlsx) file');
    }

    const ext = req.file.originalname.split('.').pop()?.toLowerCase();
    let rows: BulkImportRow[] = [];

    if (ext === 'csv') {
      const records = parseCsv(req.file.buffer.toString('utf8'), {
        columns: true,
        skip_empty_lines: true,
        trim: true,
      }) as Array<Record<string, string>>;
      rows = records.map((r) => ({
        firstName: r.firstName || r.first_name || r['First Name'] || '',
        lastName: r.lastName || r.last_name || r['Last Name'] || '',
        email: r.email || r.Email || '',
        roleCode: r.roleCode || r.role || r.Role || '',
        code: r.code || r.Code || r.employeeCode || r.rollNumber || '',
        phone: r.phone || r.Phone || '',
        departmentCode: r.departmentCode || r.department || '',
        classCode: r.classCode || r.class || '',
      }));
    } else if (ext === 'xlsx') {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(req.file.buffer as unknown as ArrayBuffer);
      const sheet = workbook.worksheets[0];
      if (!sheet) throw new AppError(400, 'EMPTY_WORKBOOK', 'Excel file contains no worksheets');

      const headers: string[] = [];
      sheet.getRow(1).eachCell((cell, colNumber) => {
        headers[colNumber] = String(cell.value ?? '').trim();
      });

      sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return;
        const obj: Record<string, string> = {};
        row.eachCell((cell, colNumber) => {
          const key = headers[colNumber];
          if (key) obj[key] = String(cell.value ?? '').trim();
        });
        rows.push({
          firstName: obj.firstName || obj.first_name || obj['First Name'] || '',
          lastName: obj.lastName || obj.last_name || obj['Last Name'] || '',
          email: obj.email || obj.Email || '',
          roleCode: obj.roleCode || obj.role || obj.Role || '',
          code: obj.code || obj.Code || '',
          phone: obj.phone || obj.Phone || '',
          departmentCode: obj.departmentCode || obj.department || '',
          classCode: obj.classCode || obj.class || '',
        });
      });
    } else {
      throw new AppError(400, 'UNSUPPORTED_FILE', 'Only .csv and .xlsx files are supported');
    }

    if (rows.length === 0) {
      throw new AppError(400, 'EMPTY_IMPORT', 'No user rows found in uploaded file');
    }

    const defaultPassword =
      typeof req.body?.defaultPassword === 'string' && req.body.defaultPassword.length >= 8
        ? req.body.defaultPassword
        : 'Welcome@1234';

    const job = jobQueue.enqueue<BulkImportJobPayload>('BULK_USER_IMPORT', req.auth!.organizationId, {
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      rows,
      defaultPassword,
    });

    res.status(202).json({
      jobId: job.id,
      status: job.status,
      totalRows: rows.length,
    });
  }),
);

// Check background job status
adminUsersRouter.get(
  '/import-jobs/:jobId',
  requirePermission(PERMISSIONS.USERS_IMPORT_EXPORT),
  asyncHandler(async (req, res) => {
    const job = jobQueue.getJob(String(req.params.jobId), req.auth!.organizationId);
    if (!job) throw new AppError(404, 'JOB_NOT_FOUND', 'Import job not found');
    res.json({ job });
  }),
);

// Get individual user details + attendance history
adminUsersRouter.get(
  '/:userId',
  requirePermission(PERMISSIONS.USERS_READ),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const user = await prisma.user.findFirst({
      where: { id: String(req.params.userId), organizationId: auth.organizationId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        code: true,
        status: true,
        emailVerified: true,
        mfaEnabled: true,
        departmentId: true,
        branchId: true,
        lastLoginAt: true,
        createdAt: true,
        department: true,
        branch: true,
        userRoles: { include: { role: true } },
        studentProfile: true,
        teacherProfile: true,
        employeeProfile: { include: { shift: true } },
        enrollments: { include: { academicClass: true, section: true, subject: true } },
        leaveBalances: true,
      },
    });
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

    const recentAttendance = await prisma.attendanceRecord.findMany({
      where: { organizationId: auth.organizationId, userId: user.id },
      orderBy: { date: 'desc' },
      take: 30,
    });

    res.json({ user, recentAttendance });
  }),
);

// Update user profile, status, department, branch, or role
adminUsersRouter.patch(
  '/:userId',
  requirePermission(PERMISSIONS.USERS_UPDATE),
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        firstName: z.string().min(1).max(60).optional(),
        lastName: z.string().min(1).max(60).optional(),
        phone: z.string().max(40).nullable().optional(),
        code: z.string().max(40).nullable().optional(),
        status: z.nativeEnum(UserStatus).optional(),
        departmentId: z.string().nullable().optional(),
        branchId: z.string().nullable().optional(),
        roleCode: z.string().optional(),
        shiftId: z.string().nullable().optional(),
      })
      .parse(req.body);

    const auth = req.auth!;
    const prisma = getPrisma();
    const target = await prisma.user.findFirst({
      where: { id: String(req.params.userId), organizationId: auth.organizationId },
      include: { userRoles: { include: { role: true } } },
    });
    if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id: target.id },
        data: {
          firstName: body.firstName ?? target.firstName,
          lastName: body.lastName ?? target.lastName,
          phone: body.phone !== undefined ? body.phone : target.phone,
          code: body.code !== undefined ? body.code : target.code,
          status: body.status ?? target.status,
          departmentId: body.departmentId !== undefined ? body.departmentId : target.departmentId,
          branchId: body.branchId !== undefined ? body.branchId : target.branchId,
        },
      });

      if (body.roleCode) {
        if (!auth.permissions.has(PERMISSIONS.ROLES_MANAGE)) {
          throw new AppError(403, 'FORBIDDEN', 'Permission roles:manage required to change user roles');
        }
        const role = await tx.role.findUnique({
          where: {
            organizationId_code: {
              organizationId: auth.organizationId,
              code: body.roleCode.toUpperCase(),
            },
          },
        });
        if (!role) throw new AppError(404, 'ROLE_NOT_FOUND', 'Role not found');
        await tx.userRole.deleteMany({
          where: { organizationId: auth.organizationId, userId: target.id },
        });
        await tx.userRole.create({
          data: {
            organizationId: auth.organizationId,
            userId: target.id,
            roleId: role.id,
            scopeType: ScopeType.ORG,
          },
        });
      }

      if (body.shiftId !== undefined) {
        await tx.employeeProfile.updateMany({
          where: { organizationId: auth.organizationId, userId: target.id },
          data: { shiftId: body.shiftId },
        });
      }

      if ((body.status && body.status !== UserStatus.ACTIVE) || body.roleCode) {
        const activeSessions = await tx.session.findMany({
          where: { userId: target.id, revokedAt: null },
          select: { tokenHash: true },
        });
        for (const s of activeSessions) {
          await getCache().del(`auth-sess:${s.tokenHash}`);
        }
        if (body.status && body.status !== UserStatus.ACTIVE) {
          await tx.session.updateMany({
            where: { userId: target.id, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }
      }

      await writeAuditLog(
        {
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: 'USER_UPDATED',
          resourceType: 'User',
          resourceId: target.id,
          beforeState: { status: target.status, departmentId: target.departmentId },
          afterState: body,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
        tx,
      );

      return u;
    });

    await invalidateOrgDashboardCache(auth.organizationId);
    res.json({ user: updated });
  }),
);

// Admin initiate password recovery for a user
adminUsersRouter.post(
  '/:userId/initiate-recovery',
  requirePermission(PERMISSIONS.USERS_UPDATE),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const user = await prisma.user.findFirst({
      where: { id: String(req.params.userId), organizationId: auth.organizationId },
    });
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

    const resetToken = generateOpaqueToken();
    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetTokenHash: sha256Hex(resetToken),
        passwordResetExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    enqueueStandaloneEmail(
      auth.organizationId,
      user.email,
      'Administrator initiated password recovery',
      `Use this recovery token to reset your password: ${resetToken}`,
    );

    await writeAuditLog({
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      action: 'USER_RECOVERY_INITIATED',
      resourceType: 'User',
      resourceId: user.id,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.json({ message: 'Recovery token generated and emailed to user', recoveryToken: resetToken });
  }),
);
