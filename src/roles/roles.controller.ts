import { BadRequestException, Body, Controller, Get, HttpCode, Param, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, OwnerOnly, type Principal, Require } from '../auth/decorators';
import { ACTIONS, MODULES } from '../auth/permissions';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const permission = z.enum(MODULES.flatMap((m) => ACTIONS.map((a) => `${m}.${a}` as const)));
const body = z.strictObject({ permissions: z.array(permission).max(MODULES.length * ACTIONS.length) });

@Controller('roles')
export class RolesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Require('settings', 'view')
  async list() {
    const roles = await this.prisma.role.findMany({ include: { permissions: true }, orderBy: { name: 'asc' } });
    return roles.map((r) => ({
      name: r.name,
      isOwner: r.isSuperAdmin,
      permissions: r.permissions.map((p) => `${p.module}.${p.action}`),
    }));
  }

  @Put(':name/permissions')
  @OwnerOnly()
  @HttpCode(204)
  async replace(
    @Param('name') name: string,
    @Body(new ZodPipe(body)) input: z.infer<typeof body>,
    @CurrentUser() me: Principal,
    @Req() req: Request,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { name }, include: { permissions: true } });
      if (role.isSuperAdmin) throw new BadRequestException('Owner permissions cannot be changed');
      const next = [...new Set(input.permissions)];
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      await tx.rolePermission.createMany({
        data: next.map((p) => {
          const [module, action] = p.split('.');
          return { roleId: role.id, module, action };
        }),
      });
      await audit(tx, {
        userId: me.userId, action: 'PERMISSIONS_CHANGED', entity: 'role', entityId: name,
        oldValue: role.permissions.map((p) => `${p.module}.${p.action}`), newValue: next, ip: req.ip,
      });
    });
  }
}
