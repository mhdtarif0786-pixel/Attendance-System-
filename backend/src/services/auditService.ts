import { Prisma } from '@prisma/client';
import { getPrisma } from '../db/prisma.js';

export interface AuditEntryInput {
  organizationId: string;
  actorUserId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  reason?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
}

export async function writeAuditLog(
  input: AuditEntryInput,
  tx?: Prisma.TransactionClient,
): Promise<void> {
  const db = tx ?? getPrisma();
  await db.auditLog.create({
    data: {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      reason: input.reason ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      beforeState:
        input.beforeState !== undefined
          ? (input.beforeState as Prisma.InputJsonValue)
          : Prisma.JsonNull,
      afterState:
        input.afterState !== undefined
          ? (input.afterState as Prisma.InputJsonValue)
          : Prisma.JsonNull,
    },
  });
}
