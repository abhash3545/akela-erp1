import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OwnerOnly } from '../auth/decorators';

@Controller('audit')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @OwnerOnly()
  async list() {
    const rows = await this.prisma.auditLog.findMany({
      orderBy: { id: 'desc' },
      take: 200,
      include: { user: { select: { employee: { select: { name: true } } } } },
    });
    return rows.map((r) => ({
      id: r.id.toString(),
      at: r.at,
      user: r.user?.employee.name ?? null,
      action: r.action,
      record: [r.entity, r.entityId].filter(Boolean).join(' '),
      oldValue: r.oldValue,
      newValue: r.newValue,
    }));
  }
}
