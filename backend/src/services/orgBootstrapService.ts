import { OrganizationType, Prisma, ScopeType, UserStatus } from '@prisma/client';
import { getPrisma } from '../db/prisma.js';
import { hashPassword } from '../security/crypto.js';
import { PERMISSIONS, SYSTEM_ROLES } from '../security/rbac.js';

const PERMISSION_DESCRIPTIONS: Record<string, { resource: string; action: string; description: string }> = {
  [PERMISSIONS.ORG_MANAGE]: { resource: 'organization', action: 'manage', description: 'Manage organization profile and structure' },
  [PERMISSIONS.ORG_SETTINGS_MANAGE]: { resource: 'organization', action: 'settings', description: 'Configure attendance policies and methods' },
  [PERMISSIONS.USERS_READ]: { resource: 'users', action: 'read', description: 'View user directory and profiles' },
  [PERMISSIONS.USERS_CREATE]: { resource: 'users', action: 'create', description: 'Create individual users' },
  [PERMISSIONS.USERS_UPDATE]: { resource: 'users', action: 'update', description: 'Edit user profiles and status' },
  [PERMISSIONS.USERS_IMPORT_EXPORT]: { resource: 'users', action: 'import_export', description: 'Bulk import and export users' },
  [PERMISSIONS.ROLES_MANAGE]: { resource: 'roles', action: 'manage', description: 'Manage roles and permissions' },
  [PERMISSIONS.INVITATIONS_MANAGE]: { resource: 'invitations', action: 'manage', description: 'Invite administrators and staff' },
  [PERMISSIONS.ATTENDANCE_READ_ALL]: { resource: 'attendance', action: 'read_all', description: 'View all organization attendance' },
  [PERMISSIONS.ATTENDANCE_READ_SCOPE]: { resource: 'attendance', action: 'read_scope', description: 'View assigned scope attendance' },
  [PERMISSIONS.ATTENDANCE_READ_OWN]: { resource: 'attendance', action: 'read_own', description: 'View own attendance records' },
  [PERMISSIONS.ATTENDANCE_MARK_OWN]: { resource: 'attendance', action: 'mark_own', description: 'Check in and out for self' },
  [PERMISSIONS.ATTENDANCE_MARK_SCOPE]: { resource: 'attendance', action: 'mark_scope', description: 'Mark attendance for assigned classes/teams' },
  [PERMISSIONS.ATTENDANCE_MARK_ALL]: { resource: 'attendance', action: 'mark_all', description: 'Mark attendance for any user' },
  [PERMISSIONS.ATTENDANCE_EDIT_VERIFIED]: { resource: 'attendance', action: 'edit_verified', description: 'Edit verified attendance with audit reason' },
  [PERMISSIONS.CORRECTIONS_SUBMIT]: { resource: 'corrections', action: 'submit', description: 'Submit attendance correction requests' },
  [PERMISSIONS.CORRECTIONS_REVIEW_SCOPE]: { resource: 'corrections', action: 'review_scope', description: 'Approve/reject scope corrections' },
  [PERMISSIONS.CORRECTIONS_REVIEW_ALL]: { resource: 'corrections', action: 'review_all', description: 'Approve/reject all corrections' },
  [PERMISSIONS.LEAVE_APPLY]: { resource: 'leave', action: 'apply', description: 'Apply for leave' },
  [PERMISSIONS.LEAVE_APPROVE_SCOPE]: { resource: 'leave', action: 'approve_scope', description: 'Approve/reject scope leave requests' },
  [PERMISSIONS.LEAVE_APPROVE_ALL]: { resource: 'leave', action: 'approve_all', description: 'Approve/reject all leave requests' },
  [PERMISSIONS.HOLIDAYS_MANAGE]: { resource: 'holidays', action: 'manage', description: 'Manage holidays and leave calendar' },
  [PERMISSIONS.REPORTS_VIEW_ALL]: { resource: 'reports', action: 'view_all', description: 'Generate organization-wide reports' },
  [PERMISSIONS.REPORTS_VIEW_SCOPE]: { resource: 'reports', action: 'view_scope', description: 'Generate assigned scope reports' },
  [PERMISSIONS.AUDIT_LOGS_READ]: { resource: 'audit', action: 'read', description: 'Inspect security and attendance audit logs' },
  [PERMISSIONS.SESSIONS_MANAGE]: { resource: 'sessions', action: 'manage', description: 'Create and manage QR/GPS attendance sessions' },
  [PERMISSIONS.ANNOUNCEMENTS_SEND]: { resource: 'announcements', action: 'send', description: 'Broadcast administrator announcements' },
};

export async function ensureSystemPermissions(tx?: Prisma.TransactionClient): Promise<Map<string, string>> {
  const db = tx ?? getPrisma();
  const existing = await db.permission.findMany();
  const permMap = new Map<string, string>(existing.map((p) => [p.code, p.id]));

  for (const code of Object.values(PERMISSIONS)) {
    if (!permMap.has(code)) {
      const meta = PERMISSION_DESCRIPTIONS[code];
      const created = await db.permission.create({
        data: {
          code,
          resource: meta.resource,
          action: meta.action,
          description: meta.description,
        },
      });
      permMap.set(code, created.id);
    }
  }
  return permMap;
}

export async function provisionOrganizationRoles(
  organizationId: string,
  tx: Prisma.TransactionClient,
): Promise<Map<string, string>> {
  const permMap = await ensureSystemPermissions(tx);
  const roleMap = new Map<string, string>();

  for (const def of SYSTEM_ROLES) {
    const role = await tx.role.create({
      data: {
        organizationId,
        code: def.code,
        name: def.name,
        description: def.description,
        isSystem: true,
        isAdminPortalRole: def.isAdminPortalRole,
      },
    });
    roleMap.set(def.code, role.id);

    const rpData = def.permissions
      .map((code) => permMap.get(code))
      .filter((id): id is string => Boolean(id))
      .map((permissionId) => ({
        roleId: role.id,
        permissionId,
      }));

    if (rpData.length > 0) {
      await tx.rolePermission.createMany({ data: rpData });
    }
  }

  return roleMap;
}

export async function provisionDefaultLeaveBalances(
  organizationId: string,
  userId: string,
  orgType: OrganizationType,
  tx: Prisma.TransactionClient,
): Promise<void> {
  const year = new Date().getUTCFullYear();
  const balances =
    orgType === OrganizationType.COMPANY
      ? [
          { leaveType: 'ANNUAL' as const, totalDays: 18 },
          { leaveType: 'SICK' as const, totalDays: 10 },
          { leaveType: 'CASUAL' as const, totalDays: 6 },
        ]
      : [
          { leaveType: 'ACADEMIC' as const, totalDays: 15 },
          { leaveType: 'SICK' as const, totalDays: 10 },
          { leaveType: 'CASUAL' as const, totalDays: 5 },
        ];

  await tx.leaveBalance.createMany({
    data: balances.map((b) => ({
      organizationId,
      userId,
      leaveType: b.leaveType,
      year,
      totalDays: b.totalDays,
      usedDays: 0,
    })),
    skipDuplicates: true,
  });
}

export async function createOrganizationWithOwner(input: {
  organizationName: string;
  slug: string;
  type: OrganizationType;
  timezone?: string;
  address?: string;
  phone?: string;
  orgEmail?: string;
  ownerFirstName: string;
  ownerLastName: string;
  ownerEmail: string;
  ownerPassword: string;
}) {
  const prisma = getPrisma();
  const passwordHash = await hashPassword(input.ownerPassword);
  await ensureSystemPermissions();

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: {
        name: input.organizationName.trim(),
        slug: input.slug.trim().toLowerCase(),
        type: input.type,
        timezone: input.timezone ?? 'UTC',
        address: input.address,
        phone: input.phone,
        email: input.orgEmail ?? input.ownerEmail.toLowerCase(),
      },
    });

    await tx.organizationSettings.create({
      data: {
        organizationId: org.id,
        workingDays:
          input.type === OrganizationType.COMPANY ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6],
        workStartTime: input.type === OrganizationType.COMPANY ? '09:00' : '08:30',
        workEndTime: input.type === OrganizationType.COMPANY ? '17:30' : '15:00',
        gracePeriodMinutes: 10,
        lateThresholdMinutes: 15,
        earlyDepartureMinutes: 15,
        halfDayThresholdMinutes: 240,
        minAttendancePercent: 75,
        allowManualCheckIn: true,
        allowQrCheckIn: true,
        allowGpsCheckIn: false,
        allowAdminMarking: true,
      },
    });

    const roleMap = await provisionOrganizationRoles(org.id, tx);
    const ownerRoleId = roleMap.get('ORG_OWNER')!;

    const owner = await tx.user.create({
      data: {
        organizationId: org.id,
        email: input.ownerEmail.trim().toLowerCase(),
        passwordHash,
        firstName: input.ownerFirstName.trim(),
        lastName: input.ownerLastName.trim(),
        code: 'ADMIN-001',
        status: UserStatus.ACTIVE,
        emailVerified: true,
      },
    });

    await tx.userRole.create({
      data: {
        organizationId: org.id,
        userId: owner.id,
        roleId: ownerRoleId,
        scopeType: ScopeType.ORG,
      },
    });

    await provisionDefaultLeaveBalances(org.id, owner.id, org.type, tx);

    return { org, owner, roleMap };
  }, { timeout: 20_000, maxWait: 10_000 });
}
