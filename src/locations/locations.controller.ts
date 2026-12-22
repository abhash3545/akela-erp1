import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, OwnerOnly, type Principal } from '../auth/decorators';
import { assertGstinMatchesState, json } from '../common/json';
import { code, gstin, required, stateCode } from '../common/schemas';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const fields = {
  name: required(200),
  address: required(500),
  district: z.string().trim().max(100).nullable().optional(),
  stateCode,
  gstin: gstin.nullable().optional(),
};
const createBody = z.strictObject({ ...fields, code, type: z.enum(['CENTRAL_WAREHOUSE', 'GODOWN', 'OUTLET']) });
const updateBody = z.strictObject({ ...fields, isActive: z.boolean() }).partial();
const companyBody = z.strictObject({ name: required(200), address: required(500), stateCode, gstin: gstin.nullable().optional() });

@Controller()
export class LocationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('company')
  company(@CurrentUser() me: Principal) {
    return this.prisma.organization.findUniqueOrThrow({ where: { id: me.organizationId } });
  }

  @Patch('company')
  @OwnerOnly()
  async updateCompany(@Body(new ZodPipe(companyBody)) body: z.infer<typeof companyBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    assertGstinMatchesState(body.gstin, body.stateCode);
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.organization.findUniqueOrThrow({ where: { id: me.organizationId } });
      const after = await tx.organization.update({ where: { id: me.organizationId }, data: body });
      await audit(tx, { userId: me.userId, action: 'COMPANY_UPDATED', entity: 'organization', entityId: after.id, oldValue: json(before), newValue: json(after), ip: req.ip });
      return after;
    });
  }

  /** Any signed-in user needs location names for drop-down lists. */
  @Get('locations')
  list(@CurrentUser() me: Principal) {
    return this.prisma.location.findMany({ where: { organizationId: me.organizationId }, orderBy: { code: 'asc' } });
  }

  @Post('locations')
  @OwnerOnly()
  async create(@Body(new ZodPipe(createBody)) body: z.infer<typeof createBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    assertGstinMatchesState(body.gstin, body.stateCode);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.location.create({ data: { ...body, organizationId: me.organizationId } });
      await audit(tx, { userId: me.userId, action: 'LOCATION_CREATED', entity: 'location', entityId: row.id, newValue: json(row), ip: req.ip });
      return row;
    });
  }

  @Patch('locations/:id')
  @OwnerOnly()
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateBody)) body: z.infer<typeof updateBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.location.findFirstOrThrow({ where: { id, organizationId: me.organizationId } });
      assertGstinMatchesState(body.gstin === undefined ? before.gstin : body.gstin, body.stateCode ?? before.stateCode);
      const after = await tx.location.update({ where: { id }, data: body });
      await audit(tx, { userId: me.userId, action: 'LOCATION_UPDATED', entity: 'location', entityId: id, oldValue: json(before), newValue: json(after), ip: req.ip });
      return after;
    });
  }
}
