import { Controller, Get } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { JournalService } from '../accounting/journal.service';
import { CurrentUser, type Principal } from '../auth/decorators';
import { fmtDate, today, toDate } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';

const NONE = '00000000-0000-0000-0000-000000000000';
type Tile = { label: string; value: number | string; kind: 'money' | 'number' | 'text'; href?: string };
type Link = { label: string; href: string };
const r2 = (n: number) => Math.round(n * 100) / 100;
const orderNo = (n: number) => `ORD-${String(n).padStart(5, '0')}`;

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly prisma: PrismaService, private readonly books: JournalService) {}

  /** Numbers for the signed-in person's home screen. Everything is read live from the database. */
  @Get()
  async home(@CurrentUser() me: Principal) {
    const role = me.isOwner ? 'Owner' : me.role;
    const day = toDate(today()), next = new Date(day.getTime() + 86400000);
    const monthStart = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1));
    const outlet = role === 'Outlet Manager' ? (me.locationId ?? NONE) : undefined;
    const orderScope: Prisma.OrderWhereInput = { customer: { organizationId: me.organizationId } };
    if (role === 'Sales Executive') Object.assign(orderScope, { OR: [{ createdById: me.userId }, { customer: { assignedExecutiveId: me.employeeId ?? NONE } }] });
    if (outlet) orderScope.locationId = outlet;
    const custScope: Prisma.CustomerWhereInput = { organizationId: me.organizationId, ...(role === 'Sales Executive' ? { assignedExecutiveId: me.employeeId ?? NONE } : {}), ...(outlet ? { locationId: outlet } : {}) };
    const invScope: Prisma.InvoiceWhereInput = { status: 'ISSUED', customer: { organizationId: me.organizationId }, ...(outlet ? { locationId: outlet } : {}), ...(role === 'Sales Executive' ? { customer: { organizationId: me.organizationId, assignedExecutiveId: me.employeeId ?? NONE } } : {}) };

    const sales = async (from: Date, to: Date) => Number((await this.prisma.invoice.aggregate({ where: { ...invScope, invoiceDate: { gte: from, lt: to } }, _sum: { total: true } }))._sum.total ?? 0);
    const bagsSold = async (from: Date, to: Date) => (await this.prisma.invoiceLine.aggregate({ where: { invoice: { ...invScope, invoiceDate: { gte: from, lt: to } } }, _sum: { bags: true } }))._sum.bags ?? 0;
    const orders = (status: Prisma.OrderWhereInput['status']) => this.prisma.order.count({ where: { ...orderScope, status } });
    const stock = async () => (await this.prisma.stockBalance.aggregate({ where: outlet ? { locationId: outlet } : { location: { organizationId: me.organizationId } }, _sum: { bags: true } }))._sum.bags ?? 0;
    const owed = async () => {
      const ids = (await this.prisma.customer.findMany({ where: custScope, select: { id: true } })).map((c) => c.id);
      const out = await this.books.outstanding(this.prisma, day, ids);
      const v = [...out.values()];
      return { total: r2(v.reduce((s, o) => s + o.balance, 0)), overdue: r2(v.reduce((s, o) => s + o.overdue, 0)) };
    };
    const cashBank = async (key: 'CASH' | 'BANK') => {
      const r = await this.prisma.$queryRaw<{ b: string }[]>`SELECT COALESCE(SUM(l.debit - l.credit),0)::text AS b FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
        WHERE a.system_key = ${key} AND e.financial_year_id IN (SELECT id FROM financial_years WHERE organization_id = ${me.organizationId}::uuid) AND (${outlet ?? null}::uuid IS NULL OR e.location_id = ${outlet ?? null}::uuid)`;
      return r2(Number(r[0]?.b ?? 0));
    };
    const receiptsToday = async () => r2(Number((await this.prisma.journalLine.aggregate({ where: { credit: { gt: 0 }, account: { systemKey: 'RECEIVABLE' }, entry: { type: 'RECEIPT', entryDate: { gte: day, lt: next }, ...(outlet ? { locationId: outlet } : {}) } }, _sum: { credit: true } }))._sum.credit ?? 0));
    const paymentsToday = async () => r2(Number((await this.prisma.journalLine.aggregate({ where: { credit: { gt: 0 }, account: { OR: [{ systemKey: 'CASH' }, { systemKey: 'BANK' }] }, entry: { type: { in: ['PAYMENT', 'EXPENSE'] }, entryDate: { gte: day, lt: next } } }, _sum: { credit: true } }))._sum.credit ?? 0));
    const followUps = async () => me.employeeId ? this.prisma.visit.count({ where: { employeeId: me.employeeId, followUpDone: false, nextFollowUp: { not: null, lte: day } } }) : 0;
    const awaiting = () => orders({ in: ['SUBMITTED', 'UNDER_REVIEW'] });
    const toDispatch = () => orders({ in: ['APPROVED', 'ASSIGNED', 'PARTIALLY_DISPATCHED'] });

    const t = (label: string, value: number | string, kind: Tile['kind'], href?: string): Tile => ({ label, value, kind, href });
    let tiles: Tile[] = [];
    if (role === 'Owner') {
      const o = await owed();
      tiles = [t("Today's sales (incl. GST)", await sales(day, next), 'money'), t('Sales this month (incl. GST)', await sales(monthStart, next), 'money'), t('Customers owe', o.total, 'money', '/customers/?tab=ageing'), t('Of which overdue', o.overdue, 'money', '/customers/?tab=ageing'),
        t('Cash balance', await cashBank('CASH'), 'money'), t('Bank balance', await cashBank('BANK'), 'money'), t('Stock (bags)', await stock(), 'number'), t('Orders awaiting approval', await awaiting(), 'number', '/orders/approvals')];
    } else if (role === 'Sales Head') {
      tiles = [t("Today's orders", await this.prisma.order.count({ where: { ...orderScope, orderDate: { gte: day, lt: next }, status: { notIn: ['DRAFT', 'CANCELLED'] } } }), 'number'), t('Bags sold this month', await bagsSold(monthStart, next), 'number'),
        t('Pending approvals', await awaiting(), 'number'), t('Visits today', await this.prisma.visit.count({ where: { visitDate: { gte: day, lt: next }, customer: { organizationId: me.organizationId } } }), 'number'), t('My follow-ups due', await followUps(), 'number')];
    } else if (role === 'Sales Executive') {
      const o = await owed();
      tiles = [t('My orders today', await this.prisma.order.count({ where: { ...orderScope, orderDate: { gte: day, lt: next }, status: { notIn: ['DRAFT', 'CANCELLED'] } } }), 'number'), t('Bags sold this month', await bagsSold(monthStart, next), 'number'),
        t('My customers owe', o.total, 'money'), t('Follow-ups due', await followUps(), 'number')];
    } else if (role === 'Accounts Manager') {
      const o = await owed();
      tiles = [t('Orders awaiting approval', await awaiting(), 'number'), t('Dispatches not yet invoiced', await this.prisma.dispatch.count({ where: { status: 'DISPATCHED', order: { customer: { organizationId: me.organizationId } }, invoices: { none: { status: 'ISSUED' } } } }), 'number', '/dispatch/?tab=dispatches'),
        t('Receipts today', await receiptsToday(), 'money', '/payments/?tab=receipts'), t('Customers owe', o.total, 'money', '/customers/?tab=ageing'), t('Cash balance', await cashBank('CASH'), 'money', '/accounts/?tab=cash'), t('Bank balance', await cashBank('BANK'), 'money', '/accounts/?tab=bank')];
    } else if (role === 'Accountant') {
      tiles = [t('Receipts today', await receiptsToday(), 'money', '/payments/?tab=receipts'), t('Payments and expenses today', await paymentsToday(), 'money', '/accounts/?tab=vouchers'), t('Cash balance', await cashBank('CASH'), 'money', '/accounts/?tab=cash'), t('Bank balance', await cashBank('BANK'), 'money', '/accounts/?tab=bank')];
    } else if (role === 'Warehouse Manager') {
      tiles = [t('Stock (bags)', await stock(), 'number'), t('Orders to dispatch', await toDispatch(), 'number'),
        t('Transfers in transit', await this.prisma.stockTransfer.count({ where: { status: 'IN_TRANSIT', fromLocation: { organizationId: me.organizationId } } }), 'number')];
    } else if (role === 'Outlet Manager') {
      const o = await owed();
      tiles = [t("Today's sales (incl. GST)", await sales(day, next), 'money'), t('Outlet stock (bags)', await stock(), 'number'), t('Outlet cash', await cashBank('CASH'), 'money'), t('Outlet bank', await cashBank('BANK'), 'money'), t('Outlet customers owe', o.total, 'money')];
    } else {
      tiles = [t('Purchases', 'Not included in this version', 'text')];
    }

    const has = (p: string) => me.isOwner || me.permissions.includes(p);
    const accountsRole = ['Owner', 'Accounts Manager', 'Accountant'].includes(role);
    const actions: Link[] = [];
    if (has('payments.create')) actions.push({ label: 'Record receipt', href: '/payments/?tab=receipts' });
    if (has('accounts.create')) actions.push({ label: 'New voucher / cash to bank', href: '/accounts/?tab=vouchers' });
    if (accountsRole && has('accounts.view')) actions.push({ label: 'Day book and reports', href: '/reports/?tab=accounts' }, { label: 'Cash book', href: '/accounts/?tab=cash' }, { label: 'Bank book', href: '/accounts/?tab=bank' });
    if (has('invoices.view') && accountsRole) actions.push({ label: 'Sales invoices', href: '/invoices/?tab=sales' });
    let overdueList: { id: string; customer: string; balance: number; overdue: number }[] = [];
    let toInvoice: { id: string; number: string; order: string; customer: string; bags: number; date: string }[] = [];
    if (accountsRole && has('customers.view')) {
      const custs = await this.prisma.customer.findMany({ where: { organizationId: me.organizationId, isActive: true }, select: { id: true, businessName: true } });
      const out = await this.books.outstanding(this.prisma, day, custs.map((c) => c.id));
      overdueList = custs.map((c) => ({ id: c.id, customer: c.businessName, balance: out.get(c.id)?.balance ?? 0, overdue: out.get(c.id)?.overdue ?? 0 }))
        .filter((c) => c.overdue > 0).sort((a, b) => b.overdue - a.overdue).slice(0, 6);
    }
    if (has('invoices.approve') || me.isOwner) {
      const ds = await this.prisma.dispatch.findMany({ where: { status: 'DISPATCHED', order: { customer: { organizationId: me.organizationId } }, invoices: { none: { status: 'ISSUED' } } }, orderBy: { dispatchDate: 'asc' }, take: 6,
        include: { order: { select: { number: true, customer: { select: { businessName: true } } } }, lines: { select: { bags: true, deliveredBags: true } } } });
      toInvoice = ds.map((d) => ({ id: d.id, number: `DSP-${String(d.number).padStart(5, '0')}`, order: orderNo(d.order.number), customer: d.order.customer.businessName, bags: d.lines.reduce((a, l) => a + (l.deliveredBags ?? l.bags), 0), date: fmtDate(d.dispatchDate) }));
    }
    const canSeeOrders = me.isOwner || me.permissions.includes('orders.view');
    const recent = canSeeOrders ? await this.prisma.order.findMany({ where: orderScope, orderBy: { createdAt: 'desc' }, take: 8, include: { customer: { select: { businessName: true } }, lines: { select: { bags: true } } } }) : [];
    return {
      role, tiles, actions, overdueList, toInvoice,
      recentOrders: recent.map((o) => ({ id: o.id, number: orderNo(o.number), date: fmtDate(o.orderDate), customer: o.customer.businessName, bags: o.lines.reduce((s, l) => s + l.bags, 0), status: o.status })),
    };
  }
}
