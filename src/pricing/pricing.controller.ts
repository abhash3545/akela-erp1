import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, type Principal, Require } from '../auth/decorators';
import { assertNotFuture, fmtDate, isoDate, toDate, today } from '../common/dates';
import { json } from '../common/json';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const createBody = z.strictObject({
  productId: z.uuid(),
  category: z.enum(['DEALER', 'DISTRIBUTOR', 'FARMER', 'RETAILER']).optional(),
  customerId: z.uuid().optional(),
  locationId: z.uuid().optional(),
  rate: z.coerce.number().min(0).max(1_000_000).multipleOf(0.01),
  effectiveFrom: isoDate,
  reason: z.string().trim().max(500).optional(),
});
const resolveQuery = z.strictObject({ productId: z.uuid(), customerId: z.uuid(), date: isoDate.optional() });

export type ResolvedRate = { rate: number; source: 'customer' | 'outlet' | 'category'; effectiveFrom: string };

/** Customer price, else category price for the outlet, else category price. Newest effective rule wins. */
export async function resolveRate(
  db: Prisma.TransactionClient,
  q: { productId: string; customerId: string; locationId?: string | null; date: string },
): Promise<ResolvedRate | null> {
  const customer = await db.customer.findUniqueOrThrow({ where: { id: q.customerId } });
  const newest = { orderBy: [{ effectiveFrom: 'desc' as const }, { createdAt: 'desc' as const }] };
  const date = toDate(q.date);
  const base = { productId: q.productId, effectiveFrom: { lte: date } };
  const attempts: [ResolvedRate['source'], Prisma.PriceRuleWhereInput][] = [
    ['customer', { ...base, customerId: customer.id }],
    ...(q.locationId ? [['outlet', { ...base, category: customer.category, locationId: q.locationId }] as [ResolvedRate['source'], Prisma.PriceRuleWhereInput]] : []),
    ['category', { ...base, category: customer.category, locationId: null }],
  ];
  for (const [source, where] of attempts) {
    const rule = await db.priceRule.findFirst({ where, ...newest });
    if (rule) return { rate: Number(rule.rate), source, effectiveFrom: fmtDate(rule.effectiveFrom) };
  }
  return null;
}

const include = {
  product: { select: { sku: true, name: true } },
  customer: { select: { number: true, businessName: true } },
  location: { select: { name: true } },
  createdBy: { select: { employee: { select: { name: true } } } },
} satisfies Prisma.PriceRuleInclude;
type Row = Prisma.PriceRuleGetPayload<{ include: typeof include }>;
const view = (r: Row) => ({
  id: r.id, productId: r.productId, sku: r.product.sku, product: r.product.name, category: r.category,
  customerId: r.customerId, customer: r.customer ? `C${String(r.customer.number).padStart(6, '0')} ${r.customer.businessName}` : null,
  locationId: r.locationId, outlet: r.location?.name ?? null, rate: Number(r.rate), effectiveFrom: fmtDate(r.effectiveFrom),
  reason: r.reason, changedBy: r.createdBy.employee.name, changedOn: fmtDate(r.createdAt),
});

@Controller('prices')
export class PricingController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Require('pricing', 'view')
  async list() {
    const rows = await this.prisma.priceRule.findMany({ include, orderBy: [{ createdAt: 'desc' }], take: 1000 });
    return rows.map(view);
  }

  @Post()
  @Require('pricing', 'create')
  create(@Body(new ZodPipe(createBody)) b: z.infer<typeof createBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    if (!!b.category === !!b.customerId) throw new BadRequestException('Choose either a customer category or one customer');
    if (b.locationId && !b.category) throw new BadRequestException('An outlet price needs a customer category');
    return this.prisma.$transaction(async (tx) => {
      await tx.product.findUniqueOrThrow({ where: { id: b.productId } });
      if (b.customerId) await tx.customer.findFirstOrThrow({ where: { id: b.customerId, organizationId: me.organizationId } });
      if (b.locationId) await tx.location.findFirstOrThrow({ where: { id: b.locationId, organizationId: me.organizationId } });
      const row = view(await tx.priceRule.create({
        data: { ...b, effectiveFrom: toDate(b.effectiveFrom), createdById: me.userId }, include,
      }));
      await audit(tx, { userId: me.userId, action: 'PRICE_SET', entity: 'price_rule', entityId: row.id, newValue: json(row), ip: req.ip });
      return row;
    });
  }

  /** The rate that applies to a customer on a date. Used when raising an order. */
  @Get('resolve')
  @Require('orders', 'view')
  async resolve(@Query(new ZodPipe(resolveQuery)) q: z.infer<typeof resolveQuery>, @CurrentUser() me: Principal) {
    const customer = await this.prisma.customer.findFirstOrThrow({ where: { id: q.customerId, organizationId: me.organizationId } });
    if (me.role === 'Sales Executive' && customer.assignedExecutiveId !== me.employeeId) throw new ForbiddenException('Not your customer');
    const found = await resolveRate(this.prisma, { productId: q.productId, customerId: q.customerId, locationId: customer.locationId, date: q.date ?? today() });
    if (!found) throw new NotFoundException('No price has been set for this product and customer');
    return found;
  }
}
