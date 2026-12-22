import { Prisma } from '@prisma/client';

export type AuditEntry = Prisma.AuditLogUncheckedCreateInput;

/** Pass the transaction client so the change and its audit row commit together. */
export const audit = (db: Prisma.TransactionClient, entry: AuditEntry) =>
  db.auditLog.create({ data: entry });
