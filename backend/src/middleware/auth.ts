import type { NextFunction, Request, Response } from 'express';
import { UserStatus } from '@prisma/client';
import { getPrisma } from '../db/prisma.js';
import { getCache } from '../infrastructure/cache.js';
import { sha256Hex } from '../security/crypto.js';
import { ADMIN_PORTAL_ROLES, type PermissionCode } from '../security/rbac.js';
import { AppError } from './errorHandler.js';

export const SESSION_COOKIE_NAME = 'ap_session';
export const CSRF_COOKIE_NAME = 'ap_csrf';

export interface UserRoleContext {
  roleCode: string;
  roleName: string;
  isAdminPortalRole: boolean;
  scopeType: string;
  scopeId: string | null;
}

export interface AuthenticatedContext {
  sessionId: string;
  userId: string;
  organizationId: string;
  organizationSlug: string;
  organizationType: string;
  email: string;
  firstName: string;
  lastName: string;
  departmentId: string | null;
  branchId: string | null;
  mfaEnabled: boolean;
  mfaPending: boolean;
  csrfToken: string;
  roles: UserRoleContext[];
  permissions: Set<string>;
  isAdminPortalAllowed: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedContext;
    }
  }
}

export function extractSessionToken(req: Request): string | null {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export async function authenticateRequest(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawToken = extractSessionToken(req);
    if (!rawToken) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
    }

    const tokenHash = sha256Hex(rawToken);
    const cacheKey = `auth-sess:${tokenHash}`;
    const cachedAuth = await getCache().get<
      Omit<AuthenticatedContext, 'permissions'> & { permissions: string[]; expiresAtMs: number }
    >(cacheKey);

    if (cachedAuth && cachedAuth.expiresAtMs > Date.now() && !cachedAuth.mfaPending) {
      req.auth = {
        ...cachedAuth,
        permissions: new Set(cachedAuth.permissions),
      };
      return next();
    }

    const prisma = getPrisma();

    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: {
        organization: {
          select: { id: true, slug: true, type: true, isActive: true },
        },
        user: {
          include: {
            userRoles: {
              include: {
                role: {
                  include: {
                    rolePermissions: {
                      include: { permission: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      return next(new AppError(401, 'SESSION_EXPIRED', 'Session is invalid or has expired'));
    }

    if (!session.organization.isActive) {
      return next(new AppError(403, 'ORGANIZATION_DISABLED', 'Organization account is inactive'));
    }

    if (session.user.status !== UserStatus.ACTIVE) {
      return next(new AppError(403, 'ACCOUNT_INACTIVE', 'User account is not active'));
    }

    const permissions = new Set<string>();
    const roles: UserRoleContext[] = [];
    let isAdminPortalAllowed = false;

    for (const ur of session.user.userRoles) {
      if (ur.organizationId !== session.organizationId) continue;
      roles.push({
        roleCode: ur.role.code,
        roleName: ur.role.name,
        isAdminPortalRole: ur.role.isAdminPortalRole || ADMIN_PORTAL_ROLES.has(ur.role.code),
        scopeType: ur.scopeType,
        scopeId: ur.scopeId,
      });
      if (ur.role.isAdminPortalRole || ADMIN_PORTAL_ROLES.has(ur.role.code)) {
        isAdminPortalAllowed = true;
      }
      for (const rp of ur.role.rolePermissions) {
        permissions.add(rp.permission.code);
      }
    }

    req.auth = {
      sessionId: session.id,
      userId: session.user.id,
      organizationId: session.organizationId,
      organizationSlug: session.organization.slug,
      organizationType: session.organization.type,
      email: session.user.email,
      firstName: session.user.firstName,
      lastName: session.user.lastName,
      departmentId: session.user.departmentId,
      branchId: session.user.branchId,
      mfaEnabled: session.user.mfaEnabled,
      mfaPending: session.mfaPending,
      csrfToken: session.csrfToken,
      roles,
      permissions,
      isAdminPortalAllowed,
    };

    if (!session.mfaPending) {
      await getCache().set(
        cacheKey,
        {
          ...req.auth,
          permissions: Array.from(permissions),
          expiresAtMs: session.expiresAt.getTime(),
        },
        30,
      );
    }

    next();
  } catch (err) {
    next(err);
  }
}

export function requireMfaCompleted(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
  }
  if (req.auth.mfaPending) {
    return next(
      new AppError(403, 'MFA_REQUIRED', 'Multi-factor authentication verification is required'),
    );
  }
  next();
}

export function requireCsrf(req: Request, _res: Response, next: NextFunction): void {
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
  if (safeMethods.has(req.method.toUpperCase())) {
    return next();
  }
  // Enforce CSRF whenever cookie authentication is used
  const hasCookieSession = Boolean(req.cookies?.[SESSION_COOKIE_NAME]);
  if (hasCookieSession && req.auth) {
    const headerToken = req.headers['x-csrf-token'];
    if (typeof headerToken !== 'string' || headerToken !== req.auth.csrfToken) {
      return next(new AppError(403, 'CSRF_INVALID', 'Invalid or missing CSRF token'));
    }
  }
  next();
}

export function requireAdminPortal(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
  }
  if (!req.auth.isAdminPortalAllowed) {
    return next(
      new AppError(403, 'ADMIN_PORTAL_FORBIDDEN', 'Administrator portal access is not permitted for your role'),
    );
  }
  next();
}

export function requirePermission(...required: PermissionCode[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
    }
    const hasAll = required.every((perm) => req.auth!.permissions.has(perm));
    if (!hasAll) {
      return next(
        new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action'),
      );
    }
    next();
  };
}

export function requireAnyPermission(...candidates: PermissionCode[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
    }
    const hasOne = candidates.some((perm) => req.auth!.permissions.has(perm));
    if (!hasOne) {
      return next(
        new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action'),
      );
    }
    next();
  };
}

/**
 * Ensures any organizationId passed in query/body/params cannot cross tenant boundaries.
 */
export function assertTenantScope(req: Request, targetOrganizationId: string | undefined | null): void {
  if (!req.auth) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  }
  if (targetOrganizationId && targetOrganizationId !== req.auth.organizationId) {
    throw new AppError(403, 'TENANT_ISOLATION_VIOLATION', 'Cross-organization access is forbidden');
  }
}
