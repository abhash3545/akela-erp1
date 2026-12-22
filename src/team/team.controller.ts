import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, type Principal, Require } from '../auth/decorators';
import { assertNotFuture, fmtDate, isoDate, today, toDate } from '../common/dates';
import { json } from '../common/json';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const NONE = '00000000-0000-0000-0000-000000000000';
const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const nextMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
const nowIst = () => new Date(Date.now() + 5.5 * 3600_000);

const visitBody = z.strictObject({
  customerId: z.uuid(), visitDate: isoDate, purpose: z.string().trim().min(2).max(200),
  notes: z.string().trim().max(1000).optional(), outcome: z.string().trim().max(300).optional(), nextFollowUp: isoDate.optional(),
});
const targetBody = z.strictObject({ employeeId: z.uuid(), month: z.string().regex(/^\d{4}-\d{2}$/, 'use YYYY-MM'), bags: z.coerce.number().int().min(1).max(10_000_000) });

/** Bags sold per executive between two dates: invoiced bags minus credit-noted bags, by the customer's assigned executive. */
export async function bagsByExecutive(prisma: PrismaService, from: Date, to: Date, orgId: string) {
  const [inv, cn] = await Promise.all([
    prisma.invoiceLine.findMany({ where: { invoice: { status: 'ISSUED', invoiceDate: { gte: from, lt: to }, customer: { organizationId: orgId } } }, select: { bags: true, taxable: true, invoice: { select: { customer: { select: { assignedExecutiveId: true } } } } } }),
    prisma.creditNoteLine.findMany({ where: { creditNote: { noteDate: { gte: from, lt: to }, invoice: { customer: { organizationId: orgId } } } }, select: { bags: true, taxable: true, creditNote: { select: { invoice: { select: { customer: { select: { assignedExecutiveId: true } } } } } } } }),
  ]);
  const m = new Map<string, { bags: number; amount: number }>();
  const add = (id: string | null, b: number, a: number) => { if (!id) return; const r = m.get(id) ?? { bags: 0, amount: 0 }; r.bags += b; r.amount += a; m.set(id, r); };
  for (const l of inv) add(l.invoice.customer.assignedExecutiveId, l.bags, Number(l.taxable));
  for (const l of cn) add(l.creditNote.invoice.customer.assignedExecutiveId, -l.bags, -Number(l.taxable));
  return m;
}

@Controller()
export class TeamController {
  constructor(private readonly prisma: PrismaService) {}

  // ── Visits and follow-ups ──
  private visitScope(me: Principal) {
    return { customer: { organizationId: me.organizationId }, ...(me.role === 'Sales Executive' ? { employeeId: me.employeeId ?? NONE } : {}) };
  }

  @Get('visits')
  @Require('visits', 'view')
  async visits(@CurrentUser() me: Principal) {
    const rows = await this.prisma.visit.findMany({ where: this.visitScope(me), include: { customer: { select: { businessName: true } }, employee: { select: { name: true } } }, orderBy: [{ visitDate: 'desc' }, { createdAt: 'desc' }], take: 500 });
    return rows.map((v) => ({ id: v.id, date: fmtDate(v.visitDate), customer: v.customer.businessName, executive: v.employee.name, purpose: v.purpose, notes: v.notes ?? '', outcome: v.outcome ?? '', nextFollowUp: v.nextFollowUp ? fmtDate(v.nextFollowUp) : '' }));
  }

  @Get('visits/followups')
  @Require('visits', 'view')
  async followups(@CurrentUser() me: Principal) {
    const rows = await this.prisma.visit.findMany({ where: { ...this.visitScope(me), nextFollowUp: { not: null }, followUpDone: false }, include: { customer: { select: { businessName: true, mobile: true } }, employee: { select: { name: true } } }, orderBy: { nextFollowUp: 'asc' }, take: 500 });
    const t = today();
    return rows.map((v) => { const due = fmtDate(v.nextFollowUp!); return { id: v.id, due, customer: v.customer.businessName, mobile: v.customer.mobile, executive: v.employee.name, purpose: v.purpose, notes: v.outcome ?? v.notes ?? '', status: due < t ? 'Overdue' : due === t ? 'Due today' : 'Upcoming' }; });
  }

  @Post('visits')
  @Require('visits', 'create')
  create(@Body(new ZodPipe(visitBody)) b: z.infer<typeof visitBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    assertNotFuture(b.visitDate);
    if (b.nextFollowUp && b.nextFollowUp < b.visitDate) throw new BadRequestException('nextFollowUp: cannot be before the visit date');
    if (!me.employeeId) throw new BadRequestException('Your login has no employee record');
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.customer.findFirst({ where: { id: b.customerId, organizationId: me.organizationId } });
      if (!c) throw new BadRequestException('customerId: not found');
      const v = await tx.visit.create({ data: { customerId: b.customerId, employeeId: me.employeeId!, visitDate: toDate(b.visitDate), purpose: b.purpose, notes: b.notes ?? null, outcome: b.outcome ?? null, nextFollowUp: b.nextFollowUp ? toDate(b.nextFollowUp) : null } });
      await audit(tx, { userId: me.userId, action: 'VISIT_CREATE', entity: 'visit', entityId: v.id, ip: req.ip });
      return { id: v.id };
    });
  }

  @Post('visits/:id/done')
  @Require('visits', 'edit')
  async done(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: Principal) {
    const v = await this.prisma.visit.findFirst({ where: { id, ...this.visitScope(me) } });
    if (!v) throw new NotFoundException('Follow-up not found');
    await this.prisma.visit.update({ where: { id }, data: { followUpDone: true } });
    return { done: true };
  }

  // ── Executives, targets, performance ──
  @Get('team/executives')
  @Require('team', 'view')
  async executives(@CurrentUser() me: Principal) {
    const emps = await this.prisma.employee.findMany({ where: { organizationId: me.organizationId, user: { role: { name: 'Sales Executive' } }, ...(me.role === 'Sales Executive' ? { id: me.employeeId ?? NONE } : {}) }, include: { _count: { select: { customers: true } } }, orderBy: { name: 'asc' } });
    return emps.map((e) => ({ id: e.id, code: e.code, name: e.name, mobile: e.mobile, territory: e.territory ?? '', customers: e._count.customers, status: e.status }));
  }

  private async execIds(me: Principal) {
    const emps = await this.prisma.employee.findMany({ where: { organizationId: me.organizationId, user: { role: { name: 'Sales Executive' } }, ...(me.role === 'Sales Executive' ? { id: me.employeeId ?? NONE } : {}) }, select: { id: true, name: true, code: true } });
    return emps;
  }

  @Get('team/territories')
  @Require('team', 'view')
  async territories(@CurrentUser() me: Principal) {
    const custs = await this.prisma.customer.findMany({ where: { organizationId: me.organizationId, isActive: true, ...(me.role === 'Sales Executive' ? { assignedExecutiveId: me.employeeId ?? NONE } : {}) }, include: { assignedExecutive: { select: { name: true, territory: true } } } });
    const m = new Map<string, { territory: string; district: string; state: string; executive: string; customers: number }>();
    for (const c of custs) {
      const t = c.assignedExecutive?.territory ?? 'Not set'; const k = `${t}|${c.district}|${c.stateCode}|${c.assignedExecutive?.name ?? ''}`;
      const r = m.get(k) ?? { territory: t, district: c.district, state: c.stateCode, executive: c.assignedExecutive?.name ?? 'Unassigned', customers: 0 }; r.customers++; m.set(k, r);
    }
    return [...m.values()].sort((a, b) => a.territory.localeCompare(b.territory)).map((r, i) => ({ id: String(i), ...r }));
  }

  @Get('team/targets')
  @Require('team', 'view')
  async targets(@Query('month') month: string | undefined, @CurrentUser() me: Principal) {
    const m = month && /^\d{4}-\d{2}$/.test(month) ? toDate(`${month}-01`) : monthStart(nowIst());
    const [emps, targets, sold] = await Promise.all([this.execIds(me), this.prisma.salesTarget.findMany({ where: { month: m } }), bagsByExecutive(this.prisma, m, nextMonth(m), me.organizationId)]);
    return emps.map((e) => {
      const t = targets.find((x) => x.employeeId === e.id)?.bags ?? 0; const a = sold.get(e.id)?.bags ?? 0;
      return { id: e.id, executive: `${e.code} ${e.name}`, month: m.toISOString().slice(0, 7), target: t, achieved: a, percent: t ? `${Math.round((a / t) * 100)}%` : '—' };
    });
  }

  @Post('team/targets')
  @Require('team', 'create')
  async setTarget(@Body(new ZodPipe(targetBody)) b: z.infer<typeof targetBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    const emp = await this.prisma.employee.findFirst({ where: { id: b.employeeId, organizationId: me.organizationId, user: { role: { name: 'Sales Executive' } } } });
    if (!emp) throw new BadRequestException('employeeId: must be a sales executive');
    const month = toDate(`${b.month}-01`);
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.salesTarget.findUnique({ where: { employeeId_month: { employeeId: b.employeeId, month } } });
      const t = await tx.salesTarget.upsert({ where: { employeeId_month: { employeeId: b.employeeId, month } }, create: { employeeId: b.employeeId, month, bags: b.bags }, update: { bags: b.bags } });
      await audit(tx, { userId: me.userId, action: 'TARGET_SET', entity: 'sales_target', entityId: t.id, oldValue: old ? json(old) : undefined, newValue: json(t), ip: req.ip });
      return { id: t.id };
    });
  }

  @Get('team/performance')
  @Require('team', 'view')
  async performance(@CurrentUser() me: Principal) {
    const now = nowIst(); const ms = monthStart(now); const me2 = nextMonth(now);
    const ys = new Date(Date.UTC(now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1, 3, 1));
    const [emps, month, year, orders, visits, targets] = await Promise.all([
      this.execIds(me), bagsByExecutive(this.prisma, ms, me2, me.organizationId), bagsByExecutive(this.prisma, ys, new Date(Date.UTC(ys.getUTCFullYear() + 1, 3, 1)), me.organizationId),
      this.prisma.order.groupBy({ by: ['createdById'], where: { orderDate: { gte: ms, lt: me2 }, status: { notIn: ['CANCELLED', 'REJECTED', 'DRAFT'] } }, _count: true }),
      this.prisma.visit.groupBy({ by: ['employeeId'], where: { visitDate: { gte: ms, lt: me2 } }, _count: true }),
      this.prisma.salesTarget.findMany({ where: { month: ms } }),
    ]);
    const users = await this.prisma.user.findMany({ where: { employeeId: { in: emps.map((e) => e.id) } }, select: { id: true, employeeId: true } });
    return emps.map((e) => {
      const uid = users.find((u) => u.employeeId === e.id)?.id; const t = targets.find((x) => x.employeeId === e.id)?.bags ?? 0; const mb = month.get(e.id)?.bags ?? 0;
      return { id: e.id, executive: `${e.code} ${e.name}`, monthBags: mb, monthSales: month.get(e.id)?.amount ?? 0, target: t, percent: t ? `${Math.round((mb / t) * 100)}%` : '—', yearSales: year.get(e.id)?.amount ?? 0, orders: orders.find((o) => o.createdById === uid)?._count ?? 0, visits: visits.find((v) => v.employeeId === e.id)?._count ?? 0 };
    });
  }
}
