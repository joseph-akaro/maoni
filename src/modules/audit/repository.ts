import type { Prisma } from "@/generated/prisma/client";
import { getDb, type Db } from "@/lib/db";

export type AuditEntryInput = {
  organizationId: string | null;
  actorType: "user" | "operator" | "system";
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Prisma.InputJsonValue;
};

export type AuditEntry = {
  id: string;
  actorType: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  createdAt: Date;
};

export async function insert(entry: AuditEntryInput, db: Db = getDb()): Promise<void> {
  await db.auditLog.create({
    data: {
      organizationId: entry.organizationId,
      actorType: entry.actorType,
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      ...(entry.metadata === undefined ? {} : { metadata: entry.metadata }),
    },
  });
}

export function listForOrganization(organizationId: string, limit: number, db: Db = getDb()): Promise<AuditEntry[]> {
  return db.auditLog.findMany({
    where: { organizationId },
    select: { id: true, actorType: true, actorId: true, action: true, targetType: true, targetId: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}
