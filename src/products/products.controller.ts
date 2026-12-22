import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, type Principal, Require } from '../auth/decorators';
import { json } from '../common/json';
import { code, required } from '../common/schemas';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const fields = {
  name: required(200),
  gradeId: z.uuid(),
  feedTypeId: z.uuid(),
  weightPerBagKg: z.coerce.number().positive().max(1000).multipleOf(0.001),
  hsnCode: z.string().regex(/^(\d{4}|\d{6}|\d{8})$/, 'must be 4, 6 or 8 digits'),
  gstRate: z.coerce.number().min(0).max(100).multipleOf(0.01),
};
const createBody = z.strictObject({ ...fields, sku: code });
const updateBody = z.strictObject({ ...fields, isActive: z.boolean() }).partial();
const nameBody = z.strictObject({ name: required(50) });

const include = { grade: true, feedType: true } satisfies Prisma.ProductInclude;
type Row = Prisma.ProductGetPayload<{ include: typeof include }>;
const view = (p: Row) => ({
  id: p.id, sku: p.sku, name: p.name, gradeId: p.gradeId, grade: p.grade.name, feedTypeId: p.feedTypeId,
  feedType: p.feedType.name, weightPerBagKg: p.weightPerBagG / 1000, hsnCode: p.hsnCode,
  gstRate: Number(p.gstRate), isActive: p.isActive,
});
const toData = <T extends { weightPerBagKg?: number }>({ weightPerBagKg, ...rest }: T) => ({
  ...rest,
  ...(weightPerBagKg === undefined ? {} : { weightPerBagG: Math.round(weightPerBagKg * 1000) }),
});

@Controller()
export class ProductsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('products')
  @Require('products', 'view')
  async list() {
    return (await this.prisma.product.findMany({ include, orderBy: { sku: 'asc' } })).map(view);
  }

  @Post('products')
  @Require('products', 'create')
  create(@Body(new ZodPipe(createBody)) body: z.infer<typeof createBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const row = view(await tx.product.create({ data: toData(body) as Prisma.ProductUncheckedCreateInput, include }));
      await audit(tx, { userId: me.userId, action: 'PRODUCT_CREATED', entity: 'product', entityId: row.id, newValue: json(row), ip: req.ip });
      return row;
    });
  }

  @Patch('products/:id')
  @Require('products', 'edit')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateBody)) body: z.infer<typeof updateBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const before = view(await tx.product.findUniqueOrThrow({ where: { id }, include }));
      const after = view(await tx.product.update({ where: { id }, data: toData(body), include }));
      await audit(tx, { userId: me.userId, action: 'PRODUCT_UPDATED', entity: 'product', entityId: id, oldValue: json(before), newValue: json(after), ip: req.ip });
      return after;
    });
  }

  @Get('grades')
  @Require('products', 'view')
  grades() {
    return this.prisma.grade.findMany({ orderBy: { name: 'asc' } });
  }

  @Post('grades')
  @Require('products', 'create')
  addGrade(@Body(new ZodPipe(nameBody)) body: z.infer<typeof nameBody>, @CurrentUser() me: Principal) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.grade.create({ data: body });
      await audit(tx, { userId: me.userId, action: 'GRADE_CREATED', entity: 'grade', entityId: row.id, newValue: json(row) });
      return row;
    });
  }

  @Get('feed-types')
  @Require('products', 'view')
  feedTypes() {
    return this.prisma.feedType.findMany({ orderBy: { name: 'asc' } });
  }

  @Post('feed-types')
  @Require('products', 'create')
  addFeedType(@Body(new ZodPipe(nameBody)) body: z.infer<typeof nameBody>, @CurrentUser() me: Principal) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.feedType.create({ data: body });
      await audit(tx, { userId: me.userId, action: 'FEED_TYPE_CREATED', entity: 'feed_type', entityId: row.id, newValue: json(row) });
      return row;
    });
  }
}
