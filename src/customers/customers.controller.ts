import { JournalService } from '../accounting/journal.service';
import { today, toDate } from '../common/dates';
import { Body, ConflictException, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, type Principal, Require } from '../auth/decorators';
import { assertGstinMatchesState, json } from '../common/json';
import { email, gstin, mobile, required, stateCode } from '../common/schemas';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const optional = (max: number) => z.string().trim().max(max).nullable().optional();
const fields = {
  name: required(200),
  businessName: required(200),
  contactPerson: optional(200),
  mobile,
  email: email.nullable().optional(),
  address: required(500),
  district: required(100),
  stateCode,
  gstin: gstin.nullable().optional(),
  category: z.enum(['DEALER', 'DISTRIBUTOR', 'FARMER', 'RETAILER']),
  territory: optional(100),
  notes: optional(2000),
  // Restricted: see assertMaySet
  assignedExecutiveId: z.uuid().nullable().optional(),
  locationId: z.uuid().nullable().optional(),
  creditLimit: z.coerce.number().min(0).max(999_999_999_999).multipleOf(0.01).optional(),
  creditDays: z.coerce.number().int().min(0).max(365).optional(),
};
const createBody = z.strictObject({ ...fields, confirmDuplicate: z.boolean().optional() });
const updateBody = z.strictObject({ ...fields, isActive: z.boolean() }).partial();

const include = { assignedExecutive: { select: { name: true } }, location: { select: { name: true } } } satisfies Prisma.CustomerInclude;
type Row = Prisma.CustomerGetPayload<{ include: typeof include }>;
const customerCode = (n: number) => `C${String(n).padStart(6, '0')}`;
const view = ({ assignedExecutive, location, number, creditLimit, organizationId: _, ...c }: Row) => ({
  ...c,
  code: customerCode(number),
  creditLimit: Number(creditLimit),
  executive: assignedExecutive?.name ?? null,
  outlet: location?.name ?? null,
});

/** Which customers this user may see or change. */
function scope(me: Principal): Prisma.CustomerWhereInput {
  const where: Prisma.CustomerWhereInput = { organizationId: me.organizationId };
  // An outlet manager without an outlet sees nothing, never everything.
  if (me.role === 'Outlet Manager') where.locationId = me.locationId ?? '00000000-0000-0000-0000-000000000000';
  return where;
}

/** Credit terms need credit approval; assignment needs a user who is not scoped to own customers. */
function assertMaySet(me: Principal, body: z.infer<typeof updateBody>) {
  if (me.isOwner) return;
  if ((body.creditLimit !== undefined || body.creditDays !== undefined) && !me.permissions.includes('credit.approve')) {
    throw new ForbiddenException('You cannot set credit terms');
  }
  const scoped = me.role === 'Sales Executive' || me.role === 'Outlet Manager';
  if (scoped && (body.assignedExecutiveId !== undefined || body.locationId !== undefined)) {
    throw new ForbiddenException('You cannot change customer assignment');
  }
}

@Controller('customers')
export class CustomersController {
  constructor(private readonly prisma: PrismaService, private readonly books: JournalService) {}

  @Get()
  @Require('customers', 'view')
  async list(@CurrentUser() me: Principal) {
    const rows = await this.prisma.customer.findMany({ where: scope(me), include, orderBy: { number: 'asc' } });
    const out = await this.books.outstanding(this.prisma, toDate(today()), rows.map((r) => r.id));
    return rows.map((r) => ({ ...view(r), outstanding: out.get(r.id)?.balance ?? 0 }));
  }

  /** Names for the "assigned executive" list, without exposing employee records. */
  @Get('executives')
  @Require('customers', 'view')
  executives(@CurrentUser() me: Principal) {
    return this.prisma.employee.findMany({
      where: { organizationId: me.organizationId, status: { not: 'LEFT' }, user: { role: { name: 'Sales Executive' } } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  @Post()
  @Require('customers', 'create')
  async create(@Body(new ZodPipe(createBody)) body: z.infer<typeof createBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    const { confirmDuplicate, ...data } = body;
    assertMaySet(me, data);
    assertGstinMatchesState(data.gstin, data.stateCode);
    if (me.role === 'Outlet Manager' && !me.locationId) throw new ForbiddenException('No outlet is assigned to you');
    await this.assertReferences(me, data);

    if (!confirmDuplicate) {
      const similar = await this.prisma.customer.findMany({
        where: {
          organizationId: me.organizationId,
          OR: [
            { mobile: data.mobile },
            ...(data.gstin ? [{ gstin: data.gstin }] : []),
            { businessName: { equals: data.businessName, mode: 'insensitive' }, district: { equals: data.district, mode: 'insensitive' } },
          ],
        },
        take: 3,
      });
      if (similar.length) {
        const names = similar.map((c) => `${customerCode(c.number)} ${c.businessName}`).join(', ');
        throw new ConflictException(`Possible duplicate of ${names}`);
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const row = view(
        await tx.customer.create({
          data: {
            ...data,
            organizationId: me.organizationId,
            ...(me.role === 'Sales Executive' ? { assignedExecutiveId: me.employeeId } : {}),
            ...(me.role === 'Outlet Manager' ? { locationId: me.locationId } : {}),
          },
          include,
        }),
      );
      await audit(tx, { userId: me.userId, action: 'CUSTOMER_CREATED', entity: 'customer', entityId: row.id, newValue: json(row), ip: req.ip });
      return row;
    });
  }

  @Patch(':id')
  @Require('customers', 'edit')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateBody)) body: z.infer<typeof updateBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    assertMaySet(me, body);
    await this.assertReferences(me, body);
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.customer.findFirstOrThrow({ where: { ...scope(me), id }, include });
      assertGstinMatchesState(body.gstin === undefined ? found.gstin : body.gstin, body.stateCode ?? found.stateCode);
      const before = view(found);
      const after = view(await tx.customer.update({ where: { id }, data: body, include }));
      await audit(tx, { userId: me.userId, action: 'CUSTOMER_UPDATED', entity: 'customer', entityId: id, oldValue: json(before), newValue: json(after), ip: req.ip });
      return after;
    });
  }

  private async assertReferences(me: Principal, data: { assignedExecutiveId?: string | null; locationId?: string | null }) {
    const organizationId = me.organizationId;
    if (data.assignedExecutiveId) await this.prisma.employee.findFirstOrThrow({ where: { id: data.assignedExecutiveId, organizationId } });
    if (data.locationId) await this.prisma.location.findFirstOrThrow({ where: { id: data.locationId, organizationId } });
  }
}
