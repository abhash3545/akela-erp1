import { BadRequestException, Controller, ForbiddenException, Get, Param, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { JournalService, paise } from '../accounting/journal.service';
import { CurrentUser, type Principal, Require } from '../auth/decorators';
import { fmtDate, today, toDate } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';
import { bagsByExecutive } from '../team/team.controller';

const NONE = '00000000-0000-0000-0000-000000000000';
type Section = { title: string; columns: string[]; rows: (string | number)[][] };
const r2 = (n: number) => Math.round(n * 100) / 100;
const nowIst = () => new Date(Date.now() + 5.5 * 3600_000);
const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

@Controller('reports')
export class ReportsController {
  constructor(private readonly prisma: PrismaService, private readonly books: JournalService) {}

  private custScope(me: Principal): Prisma.CustomerWhereInput {
    const b: Prisma.CustomerWhereInput = { organizationId: me.organizationId };
    if (me.role === 'Sales Executive') return { ...b, assignedExecutiveId: me.employeeId ?? NONE };
    if (me.role === 'Outlet Manager') return { ...b, locationId: me.locationId ?? NONE };
    return b;
  }

  private range(from?: string, to?: string) {
    const t = nowIst();
    const f = from ? toDate(from) : monthStart(t);
    const e = new Date((to ? toDate(to) : toDate(today())).getTime() + 86400000); // exclusive
    return { f, e, label: `${fmtDate(f)} to ${fmtDate(new Date(e.getTime() - 86400000))}` };
  }

  private async salesLines(me: Principal, f: Date, e: Date, extra: Prisma.InvoiceWhereInput = {}) {
    return this.prisma.invoiceLine.findMany({
      where: { invoice: { status: 'ISSUED', invoiceDate: { gte: f, lt: e }, customer: this.custScope(me), ...extra } },
      select: { bags: true, taxable: true, product: { select: { name: true } }, invoice: { select: { locationId: true, customer: { select: { id: true, businessName: true, category: true, assignedExecutive: { select: { name: true } } } } } } },
    });
  }

  @Get('summary/:kind')
  @Require('reports', 'view')
  async summary(@Param('kind') kind: string, @Query('from') from: string | undefined, @Query('to') to: string | undefined, @CurrentUser() me: Principal): Promise<{ title: string; period: string; sections: Section[] }> {
    const { f, e, label } = this.range(from, to);
    const is = (...roles: string[]) => me.isOwner || roles.includes(me.role);
    const sections: Section[] = [];
    const group = <T,>(items: T[], key: (i: T) => string, val: (i: T) => [number, number]) => {
      const m = new Map<string, [number, number]>();
      for (const i of items) { const k = key(i); const [a, b] = val(i); const o = m.get(k) ?? [0, 0]; m.set(k, [o[0] + a, o[1] + b]); }
      return [...m.entries()].sort((x, y) => y[1][1] - x[1][1]);
    };

    if (kind === 'owner') {
      if (!me.isOwner) throw new ForbiddenException('Owner only');
      const lines = await this.salesLines(me, f, e);
      const out = await this.books.outstanding(this.prisma, toDate(today()));
      const total = [...out.values()].reduce((s, o) => s + o.balance, 0), overdue = [...out.values()].reduce((s, o) => s + o.overdue, 0);
      const stock = await this.prisma.stockBalance.aggregate({ _sum: { bags: true } });
      const bal = await this.prisma.$queryRaw<{ k: string; b: string }[]>`SELECT a.system_key AS k, COALESCE(SUM(l.debit - l.credit),0)::text AS b FROM accounts a LEFT JOIN journal_lines l ON l.account_id = a.id WHERE a.is_cash OR a.is_bank GROUP BY a.system_key`;
      const pending = await this.prisma.order.count({ where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } });
      sections.push({ title: 'Business summary', columns: ['Measure', 'Value'], rows: [
        ['Sales (before GST) in period', r2(lines.reduce((s, l) => s + Number(l.taxable), 0))], ['Bags sold in period', lines.reduce((s, l) => s + l.bags, 0)],
        ['Orders waiting for approval', pending], ['Customers owe us', r2(total)], ['Of which overdue', r2(overdue)], ['Bags in stock (all locations)', stock._sum.bags ?? 0],
        ['Cash in hand', r2(Number(bal.find((x) => x.k === 'CASH')?.b ?? 0))], ['Bank balance', r2(Number(bal.find((x) => x.k === 'BANK')?.b ?? 0))] ] });
      sections.push({ title: 'Sales by product', columns: ['Product', 'Bags', 'Sales (before GST)'], rows: group(lines, (l) => l.product.name, (l) => [l.bags, Number(l.taxable)]).map(([k, [b, a]]) => [k, b, r2(a)]) });
      const names = new Map((await this.prisma.customer.findMany({ select: { id: true, businessName: true } })).map((c) => [c.id, c.businessName]));
      sections.push({ title: 'Customers who owe the most', columns: ['Customer', 'Outstanding', 'Overdue'], rows: [...out.entries()].filter(([, o]) => o.balance > 0).sort((a, b) => b[1].balance - a[1].balance).slice(0, 10).map(([id, o]) => [names.get(id) ?? id, o.balance, o.overdue]) });
    } else if (kind === 'sales') {
      if (!is('Sales Head')) throw new ForbiddenException('Sales Head and Owner only');
      const lines = await this.salesLines(me, f, e);
      sections.push({ title: 'Sales by executive', columns: ['Executive', 'Bags', 'Sales (before GST)'], rows: group(lines, (l) => l.invoice.customer.assignedExecutive?.name ?? 'Unassigned', (l) => [l.bags, Number(l.taxable)]).map(([k, [b, a]]) => [k, b, r2(a)]) });
      sections.push({ title: 'Sales by product', columns: ['Product', 'Bags', 'Sales (before GST)'], rows: group(lines, (l) => l.product.name, (l) => [l.bags, Number(l.taxable)]).map(([k, [b, a]]) => [k, b, r2(a)]) });
      sections.push({ title: 'Sales by customer category', columns: ['Category', 'Bags', 'Sales (before GST)'], rows: group(lines, (l) => l.invoice.customer.category, (l) => [l.bags, Number(l.taxable)]).map(([k, [b, a]]) => [k, b, r2(a)]) });
      const st = await this.prisma.order.groupBy({ by: ['status'], where: { orderDate: { gte: f, lt: e } }, _count: true });
      sections.push({ title: 'Orders by status', columns: ['Status', 'Orders'], rows: st.map((s) => [s.status, s._count]) });
    } else if (kind === 'executive') {
      const lines = await this.salesLines(me, f, e);
      sections.push({ title: 'My sales by customer', columns: ['Customer', 'Bags', 'Sales (before GST)'], rows: group(lines, (l) => l.invoice.customer.businessName, (l) => [l.bags, Number(l.taxable)]).map(([k, [b, a]]) => [k, b, r2(a)]) });
      const custs = await this.prisma.customer.findMany({ where: { ...this.custScope(me), isActive: true }, select: { id: true, businessName: true, creditLimit: true } });
      const out = await this.books.outstanding(this.prisma, toDate(today()), custs.map((c) => c.id));
      sections.push({ title: 'My customers: outstanding', columns: ['Customer', 'Credit limit', 'Outstanding', 'Overdue'], rows: custs.map((c) => [c.businessName, Number(c.creditLimit), out.get(c.id)?.balance ?? 0, out.get(c.id)?.overdue ?? 0]) });
      if (me.employeeId) {
        const v = await this.prisma.visit.findMany({ where: { employeeId: me.employeeId, nextFollowUp: { not: null, lte: toDate(today()) }, followUpDone: false }, include: { customer: { select: { businessName: true } } }, orderBy: { nextFollowUp: 'asc' } });
        sections.push({ title: 'Follow-ups due', columns: ['Due', 'Customer', 'Purpose'], rows: v.map((x) => [fmtDate(x.nextFollowUp!), x.customer.businessName, x.purpose]) });
      }
    } else if (kind === 'warehouse') {
      if (!is('Warehouse Manager', 'Accounts Manager', 'Sales Head') && !me.permissions.includes('inventory.view')) throw new ForbiddenException('No access');
      const bal = await this.prisma.stockBalance.findMany({ include: { location: { select: { name: true } }, product: { select: { sku: true, name: true } } }, orderBy: [{ locationId: 'asc' }, { productId: 'asc' }] });
      sections.push({ title: 'Stock now', columns: ['Location', 'Product', 'Bags', 'Tonnes'], rows: bal.filter((b) => b.bags > 0).map((b) => [b.location.name, `${b.product.sku} ${b.product.name}`, b.bags, b.bags / 20]) });
      const mv = await this.prisma.stockMovement.groupBy({ by: ['type'], where: { postingDate: { gte: f, lt: e } }, _sum: { bags: true }, _count: true });
      sections.push({ title: 'Stock movements in period', columns: ['Type', 'Entries', 'Net bags'], rows: mv.map((m) => [m.type, m._count, m._sum.bags ?? 0]) });
    } else if (kind === 'outlet') {
      return { title: 'Outlet report', period: label, sections: await this.outletRows(me, f, e) };
    } else throw new BadRequestException('Unknown report');
    return { title: kind, period: label, sections };
  }

  private async outletRows(me: Principal, f: Date, e: Date): Promise<Section[]> {
    const own = me.role === 'Outlet Manager' ? (me.locationId ?? NONE) : undefined;
    const locs = await this.prisma.location.findMany({ where: { organizationId: me.organizationId, isActive: true, ...(own ? { id: own } : {}) }, orderBy: { name: 'asc' } });
    const ids = locs.map((l) => l.id);
    const sales = await this.prisma.invoiceLine.findMany({ where: { invoice: { status: 'ISSUED', invoiceDate: { gte: f, lt: e }, locationId: { in: ids } } }, select: { bags: true, taxable: true, invoice: { select: { locationId: true } } } });
    const stock = await this.prisma.stockBalance.groupBy({ by: ['locationId'], where: { locationId: { in: ids } }, _sum: { bags: true } });
    const j = await this.prisma.$queryRaw<{ loc: string; k: string; d: string; c: string }[]>`
      SELECT e.location_id::text AS loc, COALESCE(a.system_key, g.type::text) AS k, SUM(l.debit)::text AS d, SUM(l.credit)::text AS c
      FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id JOIN account_groups g ON g.id = a.group_id
      WHERE e.entry_date >= ${f}::date AND e.entry_date < ${e}::date AND e.location_id IS NOT NULL
        AND (a.system_key IN ('COGS','SALES_RETURNS') OR g.type = 'EXPENSE' OR (e.type = 'RECEIPT' AND a.system_key = 'RECEIVABLE'))
      GROUP BY 1, 2`;
    const custs = await this.prisma.customer.findMany({ where: { organizationId: me.organizationId, locationId: { in: ids } }, select: { id: true, locationId: true } });
    const out = await this.books.outstanding(this.prisma, toDate(today()), custs.map((c) => c.id));
    return [{ title: 'Outlet comparison', columns: ['Outlet', 'Bags sold', 'Sales (before GST)', 'Collections', 'Expenses', 'Cost of goods', 'Estimated profit', 'Stock (bags)', 'Customers owe'], rows: locs.map((l) => {
      const s = sales.filter((x) => x.invoice.locationId === l.id); const amt = s.reduce((a, x) => a + Number(x.taxable), 0);
      const m = (k: string, side: 'd' | 'c') => Number(j.find((x) => x.loc === l.id && x.k === k)?.[side] ?? 0);
      const exp = m('EXPENSE', 'd') - m('EXPENSE', 'c'), cogs = m('COGS', 'd') - m('COGS', 'c'), coll = m('RECEIVABLE', 'c'), ret = m('SALES_RETURNS', 'd');
      const owed = custs.filter((c) => c.locationId === l.id).reduce((a, c) => a + (out.get(c.id)?.balance ?? 0), 0);
      return [l.name, s.reduce((a, x) => a + x.bags, 0), r2(amt), r2(coll), r2(exp), r2(cogs), r2(amt - ret - cogs - exp), stock.find((x) => x.locationId === l.id)?._sum.bags ?? 0, r2(owed)];
    }) }];
  }

  @Get('outlets/compare')
  @Require('outlets', 'view')
  async compare(@Query('from') from: string | undefined, @Query('to') to: string | undefined, @CurrentUser() me: Principal) {
    const { f, e } = this.range(from, to);
    const s = (await this.outletRows(me, f, e))[0];
    return s.rows.map((r) => Object.fromEntries(['outlet', 'bags', 'sales', 'collections', 'expenses', 'cogs', 'profit', 'stock', 'outstanding'].map((k, i) => [k, r[i]])));
  }

  // ── Customer tabs ──
  @Get('customers/history')
  @Require('customers', 'view')
  async history(@CurrentUser() me: Principal) {
    const custs = await this.prisma.customer.findMany({ where: this.custScope(me), select: { id: true, businessName: true } });
    const ids = custs.map((c) => c.id);
    const [orders, inv, vis] = await Promise.all([
      this.prisma.order.groupBy({ by: ['customerId'], where: { customerId: { in: ids }, status: { notIn: ['DRAFT', 'CANCELLED', 'REJECTED'] } }, _count: true, _max: { orderDate: true } }),
      this.prisma.invoice.groupBy({ by: ['customerId'], where: { customerId: { in: ids }, status: 'ISSUED' }, _sum: { total: true } }),
      this.prisma.visit.groupBy({ by: ['customerId'], where: { customerId: { in: ids } }, _max: { visitDate: true } }),
    ]);
    const out = await this.books.outstanding(this.prisma, toDate(today()), ids);
    return custs.map((c) => ({ id: c.id, customer: c.businessName, orders: orders.find((o) => o.customerId === c.id)?._count ?? 0,
      lastOrder: orders.find((o) => o.customerId === c.id)?._max.orderDate ? fmtDate(orders.find((o) => o.customerId === c.id)!._max.orderDate!) : '', invoiced: Number(inv.find((i) => i.customerId === c.id)?._sum.total ?? 0),
      lastVisit: vis.find((v) => v.customerId === c.id)?._max.visitDate ? fmtDate(vis.find((v) => v.customerId === c.id)!._max.visitDate!) : '', outstanding: out.get(c.id)?.balance ?? 0 }));
  }

  @Get('customers/payments')
  @Require('customers', 'view')
  async payments(@CurrentUser() me: Principal) {
    const rows = await this.prisma.journalLine.findMany({ where: { credit: { gt: 0 }, entry: { type: 'RECEIPT' }, customer: this.custScope(me) }, include: { entry: true, customer: { select: { businessName: true } } }, orderBy: { entry: { entryDate: 'desc' } }, take: 500 });
    return rows.map((l) => ({ id: l.id, date: fmtDate(l.entry.entryDate), voucher: l.entry.number, customer: l.customer!.businessName, mode: l.memo ?? '', amount: Number(l.credit) }));
  }

  @Get('customers/:id/statement')
  @Require('customers', 'view')
  async statement(@Param('id') id: string, @Query('from') from: string | undefined, @Query('to') to: string | undefined, @CurrentUser() me: Principal) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('Invalid customer');
    const c = await this.prisma.customer.findFirst({ where: { id, ...this.custScope(me) } });
    if (!c) throw new BadRequestException('Customer not found');
    const f = from ? toDate(from) : toDate(`${today().slice(0, 4)}-04-01`);
    const e = to ? toDate(to) : toDate(today());
    const base = { customerId: id, account: { systemKey: 'RECEIVABLE' } };
    const before = await this.prisma.journalLine.aggregate({ where: { ...base, entry: { entryDate: { lt: f } } }, _sum: { debit: true, credit: true } });
    const lines = await this.prisma.journalLine.findMany({ where: { ...base, entry: { entryDate: { gte: f, lte: e } } }, include: { entry: true }, orderBy: [{ entry: { entryDate: 'asc' } }, { entry: { number: 'asc' } }, { id: 'asc' }], take: 5000 });
    const numbers = [...new Set(lines.map((l) => l.entry.number))];
    const [invs, cns] = await Promise.all([
      this.prisma.invoice.findMany({ where: { number: { in: numbers } }, include: { order: { select: { number: true } }, dispatch: { select: { vehicleNo: true } }, lines: { select: { description: true, bags: true, rate: true } } } }),
      this.prisma.creditNote.findMany({ where: { number: { in: numbers } }, include: { invoice: { select: { number: true } }, lines: { select: { bags: true, invoiceLine: { select: { description: true, rate: true } } } } } }),
    ]);
    const detail = new Map<string, string>();
    for (const i of invs) detail.set(i.number, `Order ORD-${String(i.order.number).padStart(5, '0')}${i.dispatch.vehicleNo ? ` · Vehicle ${i.dispatch.vehicleNo}` : ''} · ${i.lines.map((x) => `${x.description}: ${x.bags} bags @ ₹${Number(x.rate)}`).join('; ')}`);
    for (const c of cns) detail.set(c.number, `Return against ${c.invoice.number} · ${c.lines.map((x) => `${x.invoiceLine.description}: ${x.bags} bags @ ₹${Number(x.invoiceLine.rate)}`).join('; ')} · ${c.reason}`);
    const opening = paise(before._sum.debit ?? 0) - paise(before._sum.credit ?? 0);
    let bal = opening;
    const rows = lines.map((l) => { bal += paise(l.debit) - paise(l.credit);
      const base = [l.memo, l.entry.narration].filter(Boolean).join(' · ');
      return { date: fmtDate(l.entry.entryDate), voucher: l.entry.number, type: l.entry.type, narration: detail.get(l.entry.number) ?? base, debit: Number(l.debit), credit: Number(l.credit), balance: bal / 100 }; });
    return { customer: `C${String(c.number).padStart(6, '0')} ${c.businessName}`, from: fmtDate(f), to: fmtDate(e), opening: opening / 100, rows, closing: bal / 100 };
  }

  @Get('customers/ageing')
  @Require('customers', 'view')
  async ageing(@CurrentUser() me: Principal) {
    const custs = await this.prisma.customer.findMany({ where: { ...this.custScope(me), isActive: true }, orderBy: { name: 'asc' } });
    const out = await this.books.outstanding(this.prisma, toDate(today()), custs.map((c) => c.id));
    return custs.map((c) => { const o = out.get(c.id); return { id: c.id, customer: c.businessName, outstanding: o?.balance ?? 0, current: o?.current ?? 0, d1_30: o?.d1_30 ?? 0, d31_60: o?.d31_60 ?? 0, d61_90: o?.d61_90 ?? 0, d90p: o?.d90p ?? 0 }; }).filter((r) => r.outstanding !== 0);
  }
}
