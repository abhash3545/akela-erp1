import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, OwnerOnly, type Principal, Require } from '../auth/decorators';
import { hashPassword } from '../auth/password';
import { email, mobile, password } from '../common/schemas';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const text = z.string().trim().max(100).optional();
const status = z.enum(['ACTIVE', 'ON_LEAVE', 'LEFT']);

const createBody = z.strictObject({
  code: z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9_-]{1,20}$/, 'letters, numbers, - or _ only')),
  name: z.string().trim().min(1).max(200),
  mobile,
  email: email.optional(),
  department: text,
  designation: text,
  territory: text,
  joiningDate: z.iso.date().optional(),
  locationId: z.uuid().optional(),
  status: status.default('ACTIVE'),
  /** Omit for an employee who does not use the application. */
  login: z.strictObject({ role: z.string().min(1).max(50), temporaryPassword: password }).optional(),
});
const updateBody = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  department: text,
  designation: text,
  territory: text,
  locationId: z.uuid().nullable().optional(),
  status: status.optional(),
  role: z.string().min(1).max(50).optional(),
});
const resetBody = z.strictObject({ temporaryPassword: password });

const withRole = { user: { include: { role: true } } } satisfies Prisma.EmployeeInclude;
type Row = Prisma.EmployeeGetPayload<{ include: typeof withRole }>;

/** Explicit field list: password hashes must never leave the server. */
const view = (e: Row) => ({
  id: e.id, code: e.code, name: e.name, mobile: e.mobile, email: e.email, department: e.department,
  designation: e.designation, territory: e.territory, locationId: e.locationId, joiningDate: e.joiningDate, status: e.status,
  role: e.user?.role.name ?? null,
});

@Controller('employees')
export class EmployeesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Require('employees', 'view')
  async list(@CurrentUser() me: Principal) {
    const rows = await this.prisma.employee.findMany({
      where: { organizationId: me.organizationId },
      include: withRole,
      orderBy: { code: 'asc' },
    });
    return rows.map(view);
  }

  @Post()
  @Require('employees', 'create')
  async create(
    @Body(new ZodPipe(createBody)) body: z.infer<typeof createBody>,
    @CurrentUser() me: Principal,
    @Req() req: Request,
  ) {
    const { login, joiningDate, ...data } = body;
    if (login && !me.isOwner) throw new ForbiddenException('Only the Owner can give application access');
    const passwordHash = login && (await hashPassword(login.temporaryPassword));

    return this.prisma.$transaction(async (tx) => {
      const role = login && (await tx.role.findUnique({ where: { name: login.role } }));
      if (login && !role) throw new BadRequestException('Unknown role');
      if (data.locationId) await tx.location.findFirstOrThrow({ where: { id: data.locationId, organizationId: me.organizationId } });
      const created = await tx.employee.create({
        data: {
          ...data,
          organizationId: me.organizationId,
          joiningDate: joiningDate ? new Date(joiningDate) : null,
          user: role && passwordHash ? { create: { roleId: role.id, passwordHash } } : undefined,
        },
        include: withRole,
      });
      await audit(tx, { userId: me.userId, action: 'EMPLOYEE_CREATED', entity: 'employee', entityId: created.id, newValue: JSON.parse(JSON.stringify(view(created))), ip: req.ip });
      return view(created);
    });
  }

  @Patch(':id')
  @Require('employees', 'edit')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateBody)) body: z.infer<typeof updateBody>,
    @CurrentUser() me: Principal,
    @Req() req: Request,
  ) {
    const { role: roleName, ...data } = body;
    return this.prisma.$transaction(
      async (tx) => {
        const before = await tx.employee.findFirstOrThrow({ where: { id, organizationId: me.organizationId }, include: withRole });
        if (!me.isOwner && (roleName || before.user?.role.isSuperAdmin)) {
          throw new ForbiddenException('Owner only');
        }
        if (before.user?.id === me.userId && (roleName || data.status === 'LEFT')) {
          throw new BadRequestException('You cannot change your own role or deactivate yourself');
        }
        if (roleName) {
          const role = await tx.role.findUnique({ where: { name: roleName } });
          if (!role || !before.user) throw new BadRequestException('Unknown role, or employee has no login');
          await tx.user.update({ where: { id: before.user.id }, data: { roleId: role.id } });
        }
        if (data.locationId) await tx.location.findFirstOrThrow({ where: { id: data.locationId, organizationId: me.organizationId } });
        const after = await tx.employee.update({ where: { id }, data, include: withRole });
        // Any change of access ends existing sessions immediately.
        if (before.user && (roleName || data.status === 'LEFT')) {
          await tx.session.deleteMany({ where: { userId: before.user.id } });
        }
        await audit(tx, { userId: me.userId, action: 'EMPLOYEE_UPDATED', entity: 'employee', entityId: id, oldValue: JSON.parse(JSON.stringify(view(before))), newValue: JSON.parse(JSON.stringify(view(after))), ip: req.ip });
        return view(after);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  @Post(':id/reset-password')
  @OwnerOnly()
  @HttpCode(204)
  async reset(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(resetBody)) body: z.infer<typeof resetBody>,
    @CurrentUser() me: Principal,
    @Req() req: Request,
  ) {
    const passwordHash = await hashPassword(body.temporaryPassword);
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirstOrThrow({ where: { employeeId: id, employee: { organizationId: me.organizationId } } });
      if (user.id === me.userId) throw new BadRequestException('Use change password for your own account');
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, mustChangePassword: true, failedAttempts: 0, lockedUntil: null } });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await audit(tx, { userId: me.userId, action: 'PASSWORD_RESET', entity: 'user', entityId: user.id, ip: req.ip });
    });
  }
}
