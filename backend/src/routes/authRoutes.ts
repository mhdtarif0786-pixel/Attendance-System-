import { Router, type Response } from 'express';
import { InvitationStatus, OrganizationType, ScopeType, UserStatus } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env.js';
import { getPrisma } from '../db/prisma.js';
import { getCache } from '../infrastructure/cache.js';
import {
  authenticateRequest,
  CSRF_COOKIE_NAME,
  extractSessionToken,
  requireCsrf,
  SESSION_COOKIE_NAME,
} from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { authRateLimiter } from '../middleware/rateLimit.js';
import {
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generateTotpSecret,
  hashPassword,
  sha256Hex,
  verifyPassword,
  verifyTotp,
} from '../security/crypto.js';
import { SELF_REGISTRATION_ALLOWED_ROLES } from '../security/rbac.js';
import { writeAuditLog } from '../services/auditService.js';
import { enqueueStandaloneEmail } from '../services/notificationService.js';
import {
  createOrganizationWithOwner,
  provisionDefaultLeaveBalances,
} from '../services/orgBootstrapService.js';

export const authRouter = Router();

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

function setSessionCookies(res: Response, rawToken: string, csrfToken: string): void {
  const secure = env.COOKIE_SECURE;
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DURATION_MS,
  });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DURATION_MS,
  });
}

function clearSessionCookies(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  res.clearCookie(CSRF_COOKIE_NAME, { path: '/' });
}

const registerOrgSchema = z.object({
  organizationName: z.string().min(2).max(120),
  slug: z
    .string()
    .min(2)
    .max(50)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain only lowercase letters, numbers, and hyphens'),
  type: z.nativeEnum(OrganizationType),
  timezone: z.string().min(2).max(60).optional(),
  address: z.string().max(250).optional(),
  phone: z.string().max(40).optional(),
  ownerFirstName: z.string().min(1).max(60),
  ownerLastName: z.string().min(1).max(60),
  ownerEmail: z.string().email(),
  ownerPassword: z.string().min(8).max(128),
});

const selfRegisterSchema = z.object({
  organizationSlug: z.string().min(2).max(50),
  firstName: z.string().min(1).max(60),
  lastName: z.string().min(1).max(60),
  email: z.string().email(),
  password: z.string().min(8).max(128),
  phone: z.string().max(40).optional(),
  roleCode: z.string().optional(),
  code: z.string().max(40).optional(),
});

const loginSchema = z.object({
  organizationSlug: z.string().min(1).max(50),
  email: z.string().email(),
  password: z.string().min(1),
});

// Public organization lookup for branded login pages
authRouter.get(
  '/org-lookup/:slug',
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug).trim().toLowerCase();
    const org = await getPrisma().organization.findUnique({
      where: { slug },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        logoUrl: true,
        isActive: true,
      },
    });
    if (!org || !org.isActive) {
      throw new AppError(404, 'ORG_NOT_FOUND', 'Organization not found');
    }
    res.json({ organization: org });
  }),
);

// Public list of active demo/directory organizations (slug + name + type only)
authRouter.get(
  '/organizations',
  asyncHandler(async (_req, res) => {
    const orgs = await getPrisma().organization.findMany({
      where: { isActive: true },
      select: { id: true, name: true, slug: true, type: true, logoUrl: true },
      orderBy: { name: 'asc' },
      take: 50,
    });
    res.json({ organizations: orgs });
  }),
);

// Register a brand-new organization + Organization Owner
authRouter.post(
  '/register-organization',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const body = registerOrgSchema.parse(req.body);
    const prisma = getPrisma();

    const existingOrg = await prisma.organization.findUnique({
      where: { slug: body.slug.toLowerCase() },
    });
    if (existingOrg) {
      throw new AppError(409, 'SLUG_TAKEN', 'Organization slug is already in use');
    }

    const { org, owner } = await createOrganizationWithOwner({
      organizationName: body.organizationName,
      slug: body.slug,
      type: body.type,
      timezone: body.timezone,
      address: body.address,
      phone: body.phone,
      ownerFirstName: body.ownerFirstName,
      ownerLastName: body.ownerLastName,
      ownerEmail: body.ownerEmail,
      ownerPassword: body.ownerPassword,
    });

    const rawToken = generateOpaqueToken();
    const csrfToken = generateOpaqueToken(16);
    await prisma.session.create({
      data: {
        organizationId: org.id,
        userId: owner.id,
        tokenHash: sha256Hex(rawToken),
        csrfToken,
        userAgent: req.headers['user-agent'] ?? null,
        ipAddress: req.ip ?? null,
        expiresAt: new Date(Date.now() + SESSION_DURATION_MS),
      },
    });

    await writeAuditLog({
      organizationId: org.id,
      actorUserId: owner.id,
      action: 'ORGANIZATION_REGISTERED',
      resourceType: 'Organization',
      resourceId: org.id,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      afterState: { name: org.name, slug: org.slug, type: org.type },
    });

    setSessionCookies(res, rawToken, csrfToken);
    res.status(201).json({
      organization: { id: org.id, name: org.name, slug: org.slug, type: org.type },
      user: {
        id: owner.id,
        email: owner.email,
        firstName: owner.firstName,
        lastName: owner.lastName,
        roles: ['ORG_OWNER'],
        isAdminPortalAllowed: true,
      },
      csrfToken,
    });
  }),
);

// Self-registration into an existing organization (strictly non-admin roles only)
authRouter.post(
  '/register',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const body = selfRegisterSchema.parse(req.body);
    const prisma = getPrisma();

    const org = await prisma.organization.findUnique({
      where: { slug: body.organizationSlug.trim().toLowerCase() },
    });
    if (!org || !org.isActive) {
      throw new AppError(404, 'ORG_NOT_FOUND', 'Organization not found');
    }

    const defaultRole = org.type === OrganizationType.COMPANY ? 'EMPLOYEE' : 'STUDENT';
    const requestedRole = (body.roleCode ?? defaultRole).toUpperCase();

    // Critical security check: never allow self-registration as Admin, Teacher, Manager, etc.
    if (!SELF_REGISTRATION_ALLOWED_ROLES.has(requestedRole)) {
      throw new AppError(
        403,
        'PRIVILEGE_ESCALATION_BLOCKED',
        'Administrative or managerial roles require an administrator invitation',
      );
    }

    const role = await prisma.role.findUnique({
      where: { organizationId_code: { organizationId: org.id, code: requestedRole } },
    });
    if (!role) {
      throw new AppError(400, 'INVALID_ROLE', 'Requested role is unavailable for this organization');
    }

    const emailNormalized = body.email.trim().toLowerCase();
    const existingUser = await prisma.user.findUnique({
      where: { organizationId_email: { organizationId: org.id, email: emailNormalized } },
    });
    if (existingUser) {
      throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists in this organization');
    }

    const passwordHash = await hashPassword(body.password);
    const verifyToken = generateOpaqueToken();

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          organizationId: org.id,
          email: emailNormalized,
          passwordHash,
          firstName: body.firstName.trim(),
          lastName: body.lastName.trim(),
          phone: body.phone,
          code: body.code?.trim() || null,
          status: UserStatus.ACTIVE,
          emailVerified: false,
          emailVerifyTokenHash: sha256Hex(verifyToken),
          emailVerifyExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      await tx.userRole.create({
        data: {
          organizationId: org.id,
          userId: created.id,
          roleId: role.id,
          scopeType: ScopeType.ORG,
        },
      });

      if (requestedRole === 'STUDENT') {
        await tx.studentProfile.create({
          data: { organizationId: org.id, userId: created.id },
        });
      } else {
        await tx.employeeProfile.create({
          data: { organizationId: org.id, userId: created.id },
        });
      }

      await provisionDefaultLeaveBalances(org.id, created.id, org.type, tx);
      return created;
    });

    enqueueStandaloneEmail(
      org.id,
      user.email,
      'Verify your AttendPulse email',
      `Welcome to ${org.name}. Verify your email with token: ${verifyToken}`,
    );

    const rawSession = generateOpaqueToken();
    const csrfToken = generateOpaqueToken(16);
    await prisma.session.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        tokenHash: sha256Hex(rawSession),
        csrfToken,
        userAgent: req.headers['user-agent'] ?? null,
        ipAddress: req.ip ?? null,
        expiresAt: new Date(Date.now() + SESSION_DURATION_MS),
      },
    });

    setSessionCookies(res, rawSession, csrfToken);
    res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        emailVerified: user.emailVerified,
        roles: [requestedRole],
        isAdminPortalAllowed: false,
      },
      organization: { id: org.id, name: org.name, slug: org.slug, type: org.type },
      csrfToken,
      ...(env.NODE_ENV === 'test' ? { devVerificationToken: verifyToken } : {}),
    });
  }),
);

// Login
authRouter.post(
  '/login',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const prisma = getPrisma();

    const org = await prisma.organization.findUnique({
      where: { slug: body.organizationSlug.trim().toLowerCase() },
      include: { settings: true },
    });

    if (!org || !org.isActive) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid organization, email, or password');
    }

    const emailNormalized = body.email.trim().toLowerCase();
    const user = await prisma.user.findUnique({
      where: { organizationId_email: { organizationId: org.id, email: emailNormalized } },
      include: {
        userRoles: {
          include: {
            role: {
              include: { rolePermissions: { include: { permission: true } } },
            },
          },
        },
      },
    });

    if (!user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid organization, email, or password');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const retryMinutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new AppError(
        423,
        'ACCOUNT_LOCKED',
        `Account temporarily locked due to repeated failed logins. Try again in ${retryMinutes} minute(s).`,
      );
    }

    if (user.status !== UserStatus.ACTIVE) {
      throw new AppError(403, 'ACCOUNT_INACTIVE', 'Your account is inactive or suspended. Contact your administrator.');
    }

    const passwordOk = await verifyPassword(body.password, user.passwordHash);
    if (!passwordOk) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_LOGINS;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: shouldLock ? 0 : nextAttempts,
          lockedUntil: shouldLock ? new Date(Date.now() + LOCKOUT_DURATION_MS) : null,
        },
      });
      await writeAuditLog({
        organizationId: org.id,
        actorUserId: user.id,
        action: shouldLock ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_LOGIN_FAILED',
        resourceType: 'User',
        resourceId: user.id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid organization, email, or password');
    }

    // Reset failed attempts & record last login
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
      },
    });

    const roles = user.userRoles.map((ur) => ur.role.code);
    const isAdminPortalAllowed = user.userRoles.some((ur) => ur.role.isAdminPortalRole);
    const permissions = Array.from(
      new Set(
        user.userRoles.flatMap((ur) => ur.role.rolePermissions.map((rp) => rp.permission.code)),
      ),
    );

    const mfaPending = Boolean(user.mfaEnabled);
    const rawSession = generateOpaqueToken();
    const csrfToken = generateOpaqueToken(16);

    await prisma.session.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        tokenHash: sha256Hex(rawSession),
        csrfToken,
        mfaPending,
        userAgent: req.headers['user-agent'] ?? null,
        ipAddress: req.ip ?? null,
        expiresAt: new Date(Date.now() + SESSION_DURATION_MS),
      },
    });

    await writeAuditLog({
      organizationId: org.id,
      actorUserId: user.id,
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'User',
      resourceId: user.id,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    setSessionCookies(res, rawSession, csrfToken);
    res.json({
      mfaRequired: mfaPending,
      csrfToken,
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
        type: org.type,
        logoUrl: org.logoUrl,
      },
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        emailVerified: user.emailVerified,
        mfaEnabled: user.mfaEnabled,
        roles,
        permissions,
        isAdminPortalAllowed,
      },
    });
  }),
);

// Current authenticated session info
authRouter.get(
  '/me',
  authenticateRequest,
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const prisma = getPrisma();
    const org = await prisma.organization.findUnique({
      where: { id: auth.organizationId },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        logoUrl: true,
        timezone: true,
      },
    });
    const user = await prisma.user.findUnique({
      where: { id: auth.userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        code: true,
        emailVerified: true,
        mfaEnabled: true,
        departmentId: true,
        branchId: true,
      },
    });

    res.json({
      mfaRequired: auth.mfaPending,
      csrfToken: auth.csrfToken,
      organization: org,
      user: {
        ...user,
        roles: auth.roles.map((r) => r.roleCode),
        roleDetails: auth.roles,
        permissions: Array.from(auth.permissions),
        isAdminPortalAllowed: auth.isAdminPortalAllowed,
      },
    });
  }),
);

// Logout
authRouter.post(
  '/logout',
  authenticateRequest,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const rawToken = extractSessionToken(req);
    if (rawToken) {
      await getCache().del(`auth-sess:${sha256Hex(rawToken)}`);
    }
    await getPrisma().session.update({
      where: { id: auth.sessionId },
      data: { revokedAt: new Date() },
    });
    clearSessionCookies(res);
    res.json({ message: 'Logged out successfully' });
  }),
);

// Forgot Password
authRouter.post(
  '/forgot-password',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        organizationSlug: z.string().min(1),
        email: z.string().email(),
      })
      .parse(req.body);

    const prisma = getPrisma();
    const org = await prisma.organization.findUnique({
      where: { slug: body.organizationSlug.trim().toLowerCase() },
    });

    let devResetToken: string | undefined;

    if (org && org.isActive) {
      const user = await prisma.user.findUnique({
        where: {
          organizationId_email: {
            organizationId: org.id,
            email: body.email.trim().toLowerCase(),
          },
        },
      });
      if (user && user.status === UserStatus.ACTIVE) {
        const resetToken = generateOpaqueToken();
        await prisma.user.update({
          where: { id: user.id },
          data: {
            passwordResetTokenHash: sha256Hex(resetToken),
            passwordResetExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          },
        });
        enqueueStandaloneEmail(
          org.id,
          user.email,
          'Password Reset Request',
          `Use this token to reset your password: ${resetToken}`,
        );
        if (env.NODE_ENV === 'test') {
          devResetToken = resetToken;
        }
      }
    }

    res.json({
      message: 'If an active account matches that email, password reset instructions have been sent.',
      ...(devResetToken ? { devResetToken } : {}),
    });
  }),
);

// Reset Password
authRouter.post(
  '/reset-password',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        token: z.string().min(10),
        newPassword: z.string().min(8).max(128),
      })
      .parse(req.body);

    const prisma = getPrisma();
    const tokenHash = sha256Hex(body.token.trim());
    const user = await prisma.user.findFirst({
      where: {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: { gt: new Date() },
      },
    });

    if (!user) {
      throw new AppError(400, 'INVALID_RESET_TOKEN', 'Password reset token is invalid or expired');
    }

    const passwordHash = await hashPassword(body.newPassword);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });
      // Revoke all existing sessions for security
      const activeSessions = await tx.session.findMany({
        where: { userId: user.id, revokedAt: null },
        select: { tokenHash: true },
      });
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      for (const s of activeSessions) {
        await getCache().del(`auth-sess:${s.tokenHash}`);
      }
      await writeAuditLog(
        {
          organizationId: user.organizationId,
          actorUserId: user.id,
          action: 'AUTH_PASSWORD_RESET',
          resourceType: 'User',
          resourceId: user.id,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
        tx,
      );
    });

    res.json({ message: 'Password has been reset successfully. Please sign in.' });
  }),
);

// Verify Email
authRouter.post(
  '/verify-email',
  asyncHandler(async (req, res) => {
    const body = z.object({ token: z.string().min(10) }).parse(req.body);
    const prisma = getPrisma();
    const user = await prisma.user.findFirst({
      where: {
        emailVerifyTokenHash: sha256Hex(body.token.trim()),
        emailVerifyExpiresAt: { gt: new Date() },
      },
    });

    if (!user) {
      throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Verification token is invalid or expired');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerified: true,
        emailVerifyTokenHash: null,
        emailVerifyExpiresAt: null,
      },
    });

    res.json({ message: 'Email verified successfully' });
  }),
);

// Inspect invitation token
authRouter.get(
  '/invitations/:token',
  asyncHandler(async (req, res) => {
    const tokenHash = sha256Hex(String(req.params.token));
    const invite = await getPrisma().invitation.findUnique({
      where: { tokenHash },
      include: {
        organization: { select: { id: true, name: true, slug: true, type: true } },
        role: { select: { code: true, name: true, isAdminPortalRole: true } },
      },
    });

    if (!invite || invite.status !== InvitationStatus.PENDING || invite.expiresAt <= new Date()) {
      throw new AppError(404, 'INVITATION_INVALID', 'Invitation is invalid or has expired');
    }

    res.json({
      invitation: {
        email: invite.email,
        organization: invite.organization,
        role: invite.role,
        expiresAt: invite.expiresAt,
      },
    });
  }),
);

// Accept invitation
authRouter.post(
  '/invitations/accept',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        token: z.string().min(10),
        firstName: z.string().min(1).max(60),
        lastName: z.string().min(1).max(60),
        password: z.string().min(8).max(128),
        phone: z.string().max(40).optional(),
      })
      .parse(req.body);

    const prisma = getPrisma();
    const tokenHash = sha256Hex(body.token.trim());
    const invite = await prisma.invitation.findUnique({
      where: { tokenHash },
      include: { organization: true, role: true },
    });

    if (!invite || invite.status !== InvitationStatus.PENDING || invite.expiresAt <= new Date()) {
      throw new AppError(400, 'INVITATION_INVALID', 'Invitation is invalid or has expired');
    }

    const passwordHash = await hashPassword(body.password);

    const user = await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: {
          organizationId_email: {
            organizationId: invite.organizationId,
            email: invite.email.toLowerCase(),
          },
        },
      });

      const targetUser = existing
        ? await tx.user.update({
            where: { id: existing.id },
            data: {
              firstName: body.firstName.trim(),
              lastName: body.lastName.trim(),
              passwordHash,
              phone: body.phone ?? existing.phone,
              status: UserStatus.ACTIVE,
              emailVerified: true,
            },
          })
        : await tx.user.create({
            data: {
              organizationId: invite.organizationId,
              email: invite.email.toLowerCase(),
              passwordHash,
              firstName: body.firstName.trim(),
              lastName: body.lastName.trim(),
              phone: body.phone,
              status: UserStatus.ACTIVE,
              emailVerified: true,
            },
          });

      await tx.userRole.upsert({
        where: {
          userId_roleId_scopeType_scopeId: {
            userId: targetUser.id,
            roleId: invite.roleId,
            scopeType: invite.scopeType,
            scopeId: invite.scopeId ?? '',
          },
        },
        update: {},
        create: {
          organizationId: invite.organizationId,
          userId: targetUser.id,
          roleId: invite.roleId,
          scopeType: invite.scopeType,
          scopeId: invite.scopeId,
        },
      }).catch(async () => {
        // Fallback when scopeId is null (composite unique with null in PG)
        const found = await tx.userRole.findFirst({
          where: {
            userId: targetUser.id,
            roleId: invite.roleId,
            scopeType: invite.scopeType,
            scopeId: invite.scopeId,
          },
        });
        if (!found) {
          await tx.userRole.create({
            data: {
              organizationId: invite.organizationId,
              userId: targetUser.id,
              roleId: invite.roleId,
              scopeType: invite.scopeType,
              scopeId: invite.scopeId,
            },
          });
        }
      });

      await provisionDefaultLeaveBalances(
        invite.organizationId,
        targetUser.id,
        invite.organization.type,
        tx,
      );

      await tx.invitation.update({
        where: { id: invite.id },
        data: { status: InvitationStatus.ACCEPTED, acceptedAt: new Date() },
      });

      await writeAuditLog(
        {
          organizationId: invite.organizationId,
          actorUserId: targetUser.id,
          action: 'INVITATION_ACCEPTED',
          resourceType: 'Invitation',
          resourceId: invite.id,
          afterState: { role: invite.role.code, email: invite.email },
        },
        tx,
      );

      return targetUser;
    });

    const rawSession = generateOpaqueToken();
    const csrfToken = generateOpaqueToken(16);
    await prisma.session.create({
      data: {
        organizationId: invite.organizationId,
        userId: user.id,
        tokenHash: sha256Hex(rawSession),
        csrfToken,
        userAgent: req.headers['user-agent'] ?? null,
        ipAddress: req.ip ?? null,
        expiresAt: new Date(Date.now() + SESSION_DURATION_MS),
      },
    });

    setSessionCookies(res, rawSession, csrfToken);
    res.json({
      organization: {
        id: invite.organization.id,
        name: invite.organization.name,
        slug: invite.organization.slug,
        type: invite.organization.type,
      },
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        roles: [invite.role.code],
        isAdminPortalAllowed: invite.role.isAdminPortalRole,
      },
      csrfToken,
    });
  }),
);

// MFA Setup (TOTP)
authRouter.post(
  '/mfa/setup',
  authenticateRequest,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const secret = generateTotpSecret();
    await getPrisma().user.update({
      where: { id: auth.userId },
      data: { mfaSecretEncrypted: encryptSecret(secret) },
    });

    const issuer = encodeURIComponent('AttendPulse');
    const label = encodeURIComponent(`${auth.organizationSlug}:${auth.email}`);
    const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}`;

    res.json({ secret, otpauthUrl });
  }),
);

// MFA Enable (verify first TOTP code)
authRouter.post(
  '/mfa/enable',
  authenticateRequest,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const body = z.object({ code: z.string().length(6) }).parse(req.body);
    const auth = req.auth!;
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({ where: { id: auth.userId } });
    if (!user?.mfaSecretEncrypted) {
      throw new AppError(400, 'MFA_NOT_INITIALIZED', 'Run MFA setup before enabling');
    }

    const secret = decryptSecret(user.mfaSecretEncrypted);
    if (!verifyTotp(secret, body.code)) {
      throw new AppError(400, 'INVALID_MFA_CODE', 'Invalid verification code');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { mfaEnabled: true },
    });
    res.json({ mfaEnabled: true });
  }),
);

// MFA Verify during login
authRouter.post(
  '/mfa/verify',
  authenticateRequest,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const body = z.object({ code: z.string().length(6) }).parse(req.body);
    const auth = req.auth!;
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({ where: { id: auth.userId } });

    if (!user?.mfaEnabled || !user.mfaSecretEncrypted) {
      throw new AppError(400, 'MFA_NOT_ENABLED', 'MFA is not enabled on this account');
    }

    const secret = decryptSecret(user.mfaSecretEncrypted);
    if (!verifyTotp(secret, body.code)) {
      throw new AppError(401, 'INVALID_MFA_CODE', 'Invalid authenticator code');
    }

    await prisma.session.update({
      where: { id: auth.sessionId },
      data: { mfaPending: false },
    });

    res.json({ verified: true });
  }),
);

// MFA Disable
authRouter.post(
  '/mfa/disable',
  authenticateRequest,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const body = z.object({ password: z.string().min(1) }).parse(req.body);
    const auth = req.auth!;
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({ where: { id: auth.userId } });

    if (!user || !(await verifyPassword(body.password, user.passwordHash))) {
      throw new AppError(401, 'INVALID_PASSWORD', 'Current password is incorrect');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { mfaEnabled: false, mfaSecretEncrypted: null },
    });
    res.json({ mfaEnabled: false });
  }),
);
