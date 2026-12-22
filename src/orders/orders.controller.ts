import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { JournalService } from '../accounting/journal.service';
import { audit } from '../audit/audit';
import { CurrentUser, type Principal, Require } from '../auth/decorators';
import { assertNotFuture, fmtDate, isoDate, today, toDate } from '../common/dates';
import { json } from '../common/json';
import { ZodPipe } from '../common/zod.pipe';
import { lineTax, sumTax, toPaise } from '../invoices/gst';
import { PrismaService } from '../prisma/prisma.service';
import { resolveRate } from '../pricing/pricing.controller';

const NO_LOCATION = '00000000-0000-0000-0000-000000000000';
export const orderNo = (n: number) => `ORD-${String(n).padStart(5, '0')}`;

const lineBody = z.strictObject({ productId: z.uuid(), bags: z.coerce.number().int().min(1).max(100_000), rate: z.coerce.number().positive().max(1_000_000).multipleOf(0.01).optional() });
const createBody = z.strictObject({
  customerId: z.uuid(), locationId: z.uuid().optional(), orderDate: isoDate, deliveryDate: isoDate.optional(),
  notes: z.string().trim().max(1000).optional(), submit: z.boolean().optional(), lines: z.array(lineBody).min(1).max(50),
});
const narrationBody = z.strictObject({ narration: z.string().trim().max(1000) });
const reasonBody = z.strictObject({ reason: z.string().trim().min(3).max(500) });
const approveBody = z.strictObject({
  rates: z.array(z.strictObject({ lineId: z.uuid(), rate: z.coerce.number().positive().max(1_000_000).multipleOf(0.01) })).max(50).optional(),
  rateReason: z.string().trim().min(3).max(500).optional(),
  override: z.boolean().optional(), overrideReason: z.string().trim().min(5).max(500).optional(),
});
const listQuery = z.object({ status: z.nativeEnum(OrderStatus).optional(), customerId: z.uuid().optional() });

const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED'],
  RETURNED: ['SUBMITTED', 'CANCELLED'],
  APPROVED: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['PARTIALLY_DISPATCHED', 'DISPATCHED', 'CANCELLED'],
  PARTIALLY_DISPATCHED: ['DISPATCHED', 'ASSIGNED'],
  DISPATCHED: ['INVOICED', 'PARTIALLY_DISPATCHED'],
  INVOICED: ['COMPLETED', 'DISPATCHED', 'PARTIALLY_DISPATCHED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};
export function assertTransition(from: OrderStatus, to: OrderStatus) {
  if (!TRANSITIONS[from].includes(to)) throw new BadRequestException(`An order that is ${from.toLowerCase().replace('_', ' ')} cannot become ${to.toLowerCase().replace('_', ' ')}`);
}

const orderInclude = {
  customer: { select: { id: true, name: true, businessName: true, stateCode: true, creditLimit: true, creditDays: true, assignedExecutiveId: true } },
  location: { select: { name: true } },
  createdBy: { select: { employee: { select: { name: true } } } },
  approvedBy: { select: { employee: { select: { name: true } } } },
  lines: { include: { product: { select: { sku: true, name: true, gstRate: true } } }, orderBy: { id: 'asc' as const } },
} satisfies Prisma.OrderInclude;
type OrderFull = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

const lineRate = (l: { approvedRate: Prisma.Decimal | null; listRate: Prisma.Decimal }) => Number(l.approvedRate ?? l.listRate);
function orderTotal(o: OrderFull) {
  const intra = true; // estimate only; the invoice decides by place of supply
  return sumTax(o.lines.map((l) => lineTax(l.bags, toPaise(lineRate(l)), Number(l.product.gstRate), intra))).total / 100;
}
const view = (o: OrderFull) => ({
  id: o.id, number: orderNo(o.number), status: o.status, date: fmtDate(o.orderDate), deliveryDate: o.deliveryDate ? fmtDate(o.deliveryDate) : null,
  customerId: o.customerId, customer: o.customer.businessName, location: o.location.name, locationId: o.locationId,
  bags: o.lines.reduce((s, l) => s + l.bags, 0), amount: orderTotal(o), notes: o.notes, by: o.createdBy.employee.name,
  approvedBy: o.approvedBy?.employee.name ?? null, creditOverride: o.creditOverride, overrideReason: o.overrideReason, decisionReason: o.decisionReason,
});

@Controller('orders')
export class OrdersController {
  constructor(private readonly prisma: PrismaService, private readonly books: JournalService) {}

  private scope(me: Principal): Prisma.OrderWhereInput {
    const base: Prisma.OrderWhereInput = { customer: { organizationId: me.organizationId } };
    if (me.role === 'Sales Executive') return { ...base, OR: [{ createdById: me.userId }, { customer: { assignedExecutiveId: me.employeeId ?? NO_LOCATION } }] };
    if (me.role === 'Outlet Manager') return { ...base, locationId: me.locationId ?? NO_LOCATION };
    return base;
  }

  private async load(db: Prisma.TransactionClient | PrismaService, me: Principal, id: string) {
    const o = await db.order.findFirst({ where: { id, ...this.scope(me) }, include: orderInclude });
    if (!o) throw new NotFoundException('Order not found');
    return o;
  }

  private event(tx: Prisma.TransactionClient, orderId: string, userId: string, action: string, from: OrderStatus | null, to: OrderStatus | null, note?: string) {
    return tx.orderEvent.create({ data: { orderId, userId, action, fromStatus: from, toStatus: to, note: note ?? null } });
  }

  private async move(tx: Prisma.TransactionClient, o: { id: string; status: OrderStatus }, to: OrderStatus, userId: string, action: string, note?: string, extra: Prisma.OrderUpdateManyMutationInput & { approvedById?: string } = {}) {
    assertTransition(o.status, to);
    const r = await tx.order.updateMany({ where: { id: o.id, status: o.status }, data: { status: to, ...extra } });
    if (r.count !== 1) throw new BadRequestException('The order was changed by someone else. Reload and try again.');
    await this.event(tx, o.id, userId, action, o.status, to, note);
  }

  @Get()
  @Require('orders', 'view')
  async list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>, @CurrentUser() me: Principal) {
    const rows = await this.prisma.order.findMany({ where: { ...this.scope(me), ...(q.status ? { status: q.status } : {}), ...(q.customerId ? { customerId: q.customerId } : {}) }, include: orderInclude, orderBy: { number: 'desc' }, take: 500 });
    return rows.map(view);
  }

  @Get(':id')
  @Require('orders', 'view')
  async one(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: Principal) {
    const o = await this.load(this.prisma, me, id);
    const [events, dispatches, outstanding] = await Promise.all([
      this.prisma.orderEvent.findMany({ where: { orderId: id }, include: { user: { select: { employee: { select: { name: true } } } } }, orderBy: { id: 'asc' } }),
      this.prisma.dispatch.findMany({ where: { orderId: id }, include: { invoices: { where: { status: 'ISSUED' }, select: { number: true } } }, orderBy: { number: 'asc' } }),
      this.books.outstanding(this.prisma, toDate(today()), [o.customerId]),
    ]);
    return {
      ...view(o), customerId: o.customerId,
      customerOutstanding: outstanding.get(o.customerId)?.balance ?? 0, creditLimit: Number(o.customer.creditLimit),
      lines: o.lines.map((l) => ({ id: l.id, productId: l.productId, sku: l.product.sku, product: l.product.name, bags: l.bags, listRate: Number(l.listRate), approvedRate: l.approvedRate === null ? null : Number(l.approvedRate), dispatchedBags: l.dispatchedBags, gstRate: Number(l.product.gstRate) })),
      events: events.map((e) => ({ id: e.id.toString(), at: e.createdAt.toISOString(), action: e.action, from: e.fromStatus, to: e.toStatus, note: e.note, by: e.user.employee.name })),
      dispatches: dispatches.map((d) => ({ id: d.id, number: `DSP-${String(d.number).padStart(5, '0')}`, status: d.status, date: fmtDate(d.dispatchDate), vehicleNo: d.vehicleNo, invoice: d.invoices[0]?.number ?? null })),
    };
  }

  private async priceLines(tx: Prisma.TransactionClient, customerId: string, locationId: string | null, date: string, lines: z.infer<typeof lineBody>[]) {
    const seen = new Set<string>();
    const out: { productId: string; bags: number; listRate: number }[] = [];
    for (const l of lines) {
      if (seen.has(l.productId)) throw new BadRequestException('The same product appears twice. Combine the quantities.');
      seen.add(l.productId);
      const p = await tx.product.findFirst({ where: { id: l.productId, isActive: true } });
      if (!p) throw new BadRequestException('A product on this order is not available');
      // The person taking the order types the rate. The price list is only a fallback for callers that send none.
      let rate = l.rate;
      if (rate === undefined) {
        const r = await resolveRate(tx, { productId: l.productId, customerId, locationId, date });
        if (!r) throw new BadRequestException(`Enter the rate per bag for ${p.sku}.`);
        rate = r.rate;
      }
      out.push({ productId: l.productId, bags: l.bags, listRate: rate });
    }
    return out;
  }

  @Post()
  @Require('orders', 'create')
  create(@Body(new ZodPipe(createBody)) b: z.infer<typeof createBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    assertNotFuture(b.orderDate);
    if (b.deliveryDate && b.deliveryDate < b.orderDate) throw new BadRequestException('deliveryDate: cannot be before the order date');
    return this.prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({ where: { id: b.customerId, organizationId: me.organizationId, isActive: true } });
      if (!customer) throw new BadRequestException('customerId: not found or inactive');
      if (me.role === 'Outlet Manager' && customer.locationId !== me.locationId) throw new ForbiddenException('This customer belongs to another outlet');
      let locationId = b.locationId;
      if (me.role === 'Outlet Manager') locationId = me.locationId ?? undefined;
      if (!locationId) locationId = (await tx.location.findFirst({ where: { organizationId: me.organizationId, type: 'CENTRAL_WAREHOUSE', isActive: true } }))?.id;
      if (!locationId) throw new BadRequestException('locationId: no dispatch location is available');
      await tx.location.findFirstOrThrow({ where: { id: locationId, organizationId: me.organizationId, isActive: true } });
      const lines = await this.priceLines(tx, b.customerId, customer.locationId, b.orderDate, b.lines);
      const status: OrderStatus = b.submit ? 'SUBMITTED' : 'DRAFT';
      const o = await tx.order.create({
        data: { customerId: b.customerId, locationId, orderDate: toDate(b.orderDate), deliveryDate: b.deliveryDate ? toDate(b.deliveryDate) : null, notes: b.notes ?? null, status, createdById: me.userId, lines: { create: lines } },
      });
      await this.event(tx, o.id, me.userId, 'CREATED', null, status);
      await audit(tx, { userId: me.userId, action: 'ORDER_CREATE', entity: 'order', entityId: o.id, newValue: json({ number: o.number, lines: lines.length }), ip: req.ip });
      return { id: o.id, number: orderNo(o.number), status };
    });
  }

  /** Editing is only possible before approval, by the creator or an approver. The history keeps the earlier version's event. */
  /** The person who took the order may change it while it is a draft or returned. Someone with the edit permission (Accounts Manager, Sales Head) may also change it while it waits for approval. */
  @Put(':id')
  @Require('orders', 'view')
  edit(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(createBody)) b: z.infer<typeof createBody>, @CurrentUser() me: Principal) {
    assertNotFuture(b.orderDate);
    return this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, me, id);
      const owns = o.createdById === me.userId && (me.isOwner || me.permissions.includes('orders.create')) && ['DRAFT', 'RETURNED'].includes(o.status);
      const reviews = (me.isOwner || me.permissions.includes('orders.edit')) && ['SUBMITTED', 'UNDER_REVIEW', 'RETURNED'].includes(o.status);
      if (!owns && !reviews && !(me.isOwner && ['DRAFT', 'RETURNED', 'SUBMITTED', 'UNDER_REVIEW'].includes(o.status))) throw new ForbiddenException('You cannot edit this order in its current state');
      if (b.customerId !== o.customerId) throw new BadRequestException('The customer cannot be changed. Create a new order.');
      const lines = await this.priceLines(tx, o.customerId, o.locationId, b.orderDate, b.lines);
      await tx.orderLine.deleteMany({ where: { orderId: id } });
      await tx.order.update({ where: { id }, data: { orderDate: toDate(b.orderDate), deliveryDate: b.deliveryDate ? toDate(b.deliveryDate) : o.deliveryDate, notes: b.notes ?? null, lines: { create: lines } } });
      await this.event(tx, id, me.userId, 'EDITED', o.status, o.status, `${lines.length} lines, ${lines.reduce((s, l) => s + l.bags, 0)} bags, ${lines.map((l) => l.listRate).join('/')} per bag`);
      return { id };
    });
  }

  /** Narration (discount, terms, remarks) can be added or changed by anyone who can see the order, like a Tally narration. Every change is logged. */
  @Patch(':id/narration')
  @Require('orders', 'view')
  narration(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(narrationBody)) b: z.infer<typeof narrationBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, me, id);
      if (['CANCELLED', 'REJECTED'].includes(o.status)) throw new BadRequestException('A cancelled or rejected order cannot be changed');
      const next = b.narration || null;
      if ((o.notes ?? null) === next) return { narration: next };
      await tx.order.update({ where: { id }, data: { notes: next } });
      await this.event(tx, id, me.userId, 'NARRATION_EDITED', o.status, o.status, `Was: ${(o.notes ?? '(empty)').slice(0, 400)}`);
      await audit(tx, { userId: me.userId, action: 'ORDER_NARRATION', entity: 'order', entityId: id, oldValue: json({ narration: o.notes }), newValue: json({ narration: next }), ip: req.ip });
      return { narration: next };
    });
  }

  @Post(':id/submit')
  @Require('orders', 'create')
  submit(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: Principal) {
    return this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, me, id);
      await this.move(tx, o, 'SUBMITTED', me.userId, 'SUBMITTED');
      return { status: 'SUBMITTED' };
    });
  }

  private async asApprover(me: Principal, o: OrderFull) {
    if (o.createdById === me.userId && !me.isOwner) throw new ForbiddenException('You cannot decide on your own order');
  }

  @Post(':id/review')
  @Require('orders', 'approve')
  review(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: Principal) {
    return this.prisma.$transaction(async (tx) => { const o = await this.load(tx, me, id); await this.asApprover(me, o); await this.move(tx, o, 'UNDER_REVIEW', me.userId, 'REVIEW_STARTED'); return { status: 'UNDER_REVIEW' }; });
  }

  @Post(':id/return')
  @Require('orders', 'approve')
  returnOrder(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonBody)) b: { reason: string }, @CurrentUser() me: Principal) {
    return this.prisma.$transaction(async (tx) => { const o = await this.load(tx, me, id); await this.asApprover(me, o); await this.move(tx, o, 'RETURNED', me.userId, 'RETURNED', b.reason, { decisionReason: b.reason }); return { status: 'RETURNED' }; });
  }

  @Post(':id/reject')
  @Require('orders', 'approve')
  reject(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonBody)) b: { reason: string }, @CurrentUser() me: Principal) {
    return this.prisma.$transaction(async (tx) => { const o = await this.load(tx, me, id); await this.asApprover(me, o); await this.move(tx, o, 'REJECTED', me.userId, 'REJECTED', b.reason, { decisionReason: b.reason }); return { status: 'REJECTED' }; });
  }

  @Post(':id/approve')
  @Require('orders', 'approve')
  approve(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(approveBody)) b: z.infer<typeof approveBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, me, id);
      await this.asApprover(me, o);
      assertTransition(o.status, 'APPROVED');
      // Final rates: the list rate unless the approver changed it (with a reason that is logged).
      const final = new Map(o.lines.map((l) => [l.id, Number(l.listRate)]));
      if (b.rates?.length) {
        if (!b.rateReason) throw new BadRequestException('rateReason: required when changing a rate');
        for (const r of b.rates) {
          const line = o.lines.find((l) => l.id === r.lineId);
          if (!line) throw new BadRequestException('A rate refers to a line that is not on this order');
          if (r.rate !== Number(line.listRate)) {
            await this.event(tx, id, me.userId, 'RATE_CHANGE', o.status, o.status, `${line.product.sku}: ${Number(line.listRate)} to ${r.rate}. ${b.rateReason}`);
            final.set(line.id, r.rate);
          }
        }
      }
      // Credit check against the ledger, not a stored number.
      const out = (await this.books.outstanding(tx, toDate(today()), [o.customerId])).get(o.customerId)?.balance ?? 0;
      const value = sumTax(o.lines.map((l) => lineTax(l.bags, toPaise(final.get(l.id)!), Number(l.product.gstRate), true))).total / 100;
      const limit = Number(o.customer.creditLimit);
      const exceeds = out + value > limit;
      let overridden = false;
      if (exceeds) {
        if (!b.override) throw new BadRequestException(`Credit limit exceeded: outstanding ₹${out.toFixed(2)} + this order ₹${value.toFixed(2)} is more than the limit of ₹${limit.toFixed(2)}. An authorised person can override with a reason.`);
        if (!me.isOwner && !me.permissions.includes('credit.approve')) throw new ForbiddenException('You are not allowed to override a credit limit');
        if (!b.overrideReason) throw new BadRequestException('overrideReason: required to override the credit limit');
        overridden = true;
      }
      for (const l of o.lines) await tx.orderLine.update({ where: { id: l.id }, data: { approvedRate: final.get(l.id)! } });
      await this.move(tx, o, 'APPROVED', me.userId, 'APPROVED', overridden ? `Credit override: ${b.overrideReason}` : undefined,
        { approvedById: me.userId, approvedAt: new Date(), creditOverride: overridden, overrideReason: overridden ? b.overrideReason! : null });
      if (overridden) await audit(tx, { userId: me.userId, action: 'CREDIT_OVERRIDE', entity: 'order', entityId: id, newValue: json({ outstanding: out, orderValue: value, limit, reason: b.overrideReason }), ip: req.ip });
      return { status: 'APPROVED', overridden };
    });
  }

  @Post(':id/assign')
  @Require('dispatch', 'create')
  assign(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.strictObject({ locationId: z.uuid().optional() }))) b: { locationId?: string }, @CurrentUser() me: Principal) {
    return this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, me, id);
      if (b.locationId && b.locationId !== o.locationId) {
        if (me.role === 'Outlet Manager') throw new ForbiddenException('You can only assign to your own outlet');
        await tx.location.findFirstOrThrow({ where: { id: b.locationId, organizationId: me.organizationId, isActive: true } });
        await tx.order.update({ where: { id }, data: { locationId: b.locationId } });
      }
      await this.move(tx, o, 'ASSIGNED', me.userId, 'ASSIGNED', b.locationId ? 'Dispatch location changed' : undefined);
      return { status: 'ASSIGNED' };
    });
  }

  @Post(':id/cancel')
  @Require('orders', 'create')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonBody)) b: { reason: string }, @CurrentUser() me: Principal) {
    return this.prisma.$transaction(async (tx) => {
      const o = await this.load(tx, me, id);
      const early = ['DRAFT', 'SUBMITTED', 'RETURNED'].includes(o.status);
      if (early && o.createdById !== me.userId && !me.isOwner && !me.permissions.includes('orders.approve')) throw new ForbiddenException('Only the creator or an approver can cancel this order');
      if (!early && !me.isOwner && !me.permissions.includes('orders.approve')) throw new ForbiddenException('Only an approver can cancel an approved order');
      if (o.lines.some((l) => l.dispatchedBags > 0)) throw new BadRequestException('Goods have already been dispatched for this order');
      await this.move(tx, o, 'CANCELLED', me.userId, 'CANCELLED', b.reason, { decisionReason: b.reason });
      return { status: 'CANCELLED' };
    });
  }

  @Post(':id/complete')
  @Require('orders', 'approve')
  complete(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: Principal) {
    return this.prisma.$transaction(async (tx) => { const o = await this.load(tx, me, id); await this.move(tx, o, 'COMPLETED', me.userId, 'COMPLETED'); return { status: 'COMPLETED' }; });
  }
}
