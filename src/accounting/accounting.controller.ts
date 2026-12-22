import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, OwnerOnly, type Principal, Require } from '../auth/decorators';
import { assertNotFuture, fmtDate, isoDate, today, toDate } from '../common/dates';
import { json } from '../common/json';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { JournalService, type Line, paise } from './journal.service';

const NO_LOCATION = '00000000-0000-0000-0000-000000000000';
const scopeLoc = (me: Principal) => (me.role === 'Outlet Manager' ? (me.locationId ?? NO_LOCATION) : undefined);
const money = z.coerce.number().positive().max(100_000_000).multipleOf(0.01);
const rup = (p: bigint | number | string | null) => Number(p ?? 0) / 100;

const yearBody = z.strictObject({ label: z.string().trim().min(4).max(20), startDate: isoDate, endDate: isoDate });
const accountBody = z.strictObject({
  code: z.string().trim().regex(/^\d{4,10}$/, 'digits only, 4 to 10'), name: z.string().trim().min(2).max(150),
  groupId: z.uuid(), isCash: z.boolean().optional(), isBank: z.boolean().optional(), locationId: z.uuid().optional(),
});
const voucherBody = z.strictObject({
  type: z.enum(['JOURNAL', 'PAYMENT', 'RECEIPT', 'CONTRA', 'EXPENSE']),
  date: isoDate, narration: z.string().trim().min(2).max(500), locationId: z.uuid().optional(),
  amount: money.optional(),
  cashBankId: z.uuid().optional(), accountId: z.uuid().optional(), customerId: z.uuid().optional(),
  lines: z.array(z.strictObject({ accountId: z.uuid(), customerId: z.uuid().optional(), debit: z.coerce.number().min(0).optional(), credit: z.coerce.number().min(0).optional() })).max(50).optional(),
});
const openingBody = z.strictObject({
  date: isoDate,
  lines: z.array(z.strictObject({ accountId: z.uuid(), customerId: z.uuid().optional(), debit: z.coerce.number().min(0).optional(), credit: z.coerce.number().min(0).optional() })).min(1).max(200),
});
const range = z.object({ from: isoDate.optional(), to: isoDate.optional(), accountId: z.uuid().optional(), customerId: z.uuid().optional(), type: z.string().optional() });

@Controller('accounting')
export class AccountingController {
  constructor(private readonly prisma: PrismaService, private readonly books: JournalService) {}

  // ── Financial years ──
  @Get('years')
  @Require('accounts', 'view')
  async years(@CurrentUser() me: Principal) {
    const r = await this.prisma.financialYear.findMany({ where: { organizationId: me.organizationId }, orderBy: { startDate: 'desc' } });
    return r.map((y) => ({ id: y.id, label: y.label, from: fmtDate(y.startDate), to: fmtDate(y.endDate), status: y.isClosed ? 'Closed' : 'Open' }));
  }

  @Post('years')
  @OwnerOnly()
  async createYear(@Body(new ZodPipe(yearBody)) b: z.infer<typeof yearBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    if (b.endDate <= b.startDate) throw new BadRequestException('endDate: must be after the start date');
    const clash = await this.prisma.financialYear.findFirst({ where: { organizationId: me.organizationId, startDate: { lte: toDate(b.endDate) }, endDate: { gte: toDate(b.startDate) } } });
    if (clash) throw new BadRequestException('This overlaps financial year ' + clash.label);
    return this.prisma.$transaction(async (tx) => {
      const y = await tx.financialYear.create({ data: { organizationId: me.organizationId, label: b.label, startDate: toDate(b.startDate), endDate: toDate(b.endDate) } });
      await audit(tx, { userId: me.userId, action: 'FY_CREATE', entity: 'financial_year', entityId: y.id, newValue: json(y), ip: req.ip });
      return { id: y.id };
    });
  }

  @Post('years/:id/close')
  @OwnerOnly()
  async closeYear(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const y = await tx.financialYear.findFirst({ where: { id, organizationId: me.organizationId } });
      if (!y) throw new NotFoundException('Financial year not found');
      await tx.financialYear.update({ where: { id }, data: { isClosed: true } });
      await audit(tx, { userId: me.userId, action: 'FY_CLOSE', entity: 'financial_year', entityId: id, ip: req.ip });
      return { closed: true };
    });
  }

  // ── Chart of accounts ──
  @Get('account-groups')
  @Require('accounts', 'view')
  groups() { return this.prisma.accountGroup.findMany({ orderBy: { code: 'asc' } }); }

  @Get('accounts')
  @Require('accounts', 'view')
  async accounts() {
    const r = await this.prisma.account.findMany({ include: { group: true }, orderBy: { code: 'asc' } });
    return r.map((a) => ({ id: a.id, code: a.code, name: a.name, group: a.group.name, type: a.group.type, system: !!a.systemKey, cashBank: a.isCash ? 'Cash' : a.isBank ? 'Bank' : '', status: a.isActive ? 'Active' : 'Inactive' }));
  }

  @Post('accounts')
  @Require('accounts', 'approve')
  async createAccount(@Body(new ZodPipe(accountBody)) b: z.infer<typeof accountBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      if (await tx.account.findUnique({ where: { code: b.code } })) throw new BadRequestException('code: already used');
      await tx.accountGroup.findUniqueOrThrow({ where: { id: b.groupId } });
      const a = await tx.account.create({ data: { ...b, isCash: b.isCash ?? false, isBank: b.isBank ?? false } });
      await audit(tx, { userId: me.userId, action: 'ACCOUNT_CREATE', entity: 'account', entityId: a.id, newValue: json(a), ip: req.ip });
      return { id: a.id };
    });
  }

  // ── Vouchers ──
  @Get('vouchers')
  @Require('accounts', 'view')
  async vouchers(@Query(new ZodPipe(range)) q: z.infer<typeof range>, @CurrentUser() me: Principal) {
    const loc = scopeLoc(me);
    const rows = await this.prisma.journalEntry.findMany({
      where: { financialYear: { organizationId: me.organizationId }, ...(loc ? { locationId: loc } : {}), ...(q.type ? { type: q.type as never } : {}),
        entryDate: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) } },
      include: { lines: { include: { account: { select: { name: true } } } }, createdBy: { select: { employee: { select: { name: true } } } }, reversedBy: { select: { number: true } } },
      orderBy: [{ entryDate: 'desc' }, { number: 'desc' }], take: 500,
    });
    return rows.map((e) => ({
      id: e.id, number: e.number, date: fmtDate(e.entryDate), type: e.type, narration: e.narration,
      amount: e.lines.reduce((s, l) => s + paise(l.debit), 0) / 100,
      accounts: e.lines.map((l) => `${l.account.name} ${Number(l.debit) > 0 ? 'Dr' : 'Cr'}`).join(', '),
      status: e.reversedBy ? `Reversed by ${e.reversedBy.number}` : e.type === 'REVERSAL' ? 'Reversal' : 'Posted', by: e.createdBy.employee.name,
    }));
  }

  @Post('vouchers')
  @Require('accounts', 'create')
  create(@Body(new ZodPipe(voucherBody)) b: z.infer<typeof voucherBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    assertNotFuture(b.date);
    const own = scopeLoc(me);
    if (own && b.locationId && b.locationId !== own) throw new ForbiddenException('You can only post for your own outlet');
    const locationId = own ?? b.locationId ?? null;
    if (b.type === 'JOURNAL' && !me.isOwner && !me.permissions.includes('accounts.approve')) throw new ForbiddenException('Journal entries need approval rights');
    return this.prisma.$transaction(async (tx) => {
      let lines: Line[];
      if (b.type === 'JOURNAL') {
        if (!b.lines?.length) throw new BadRequestException('lines: required for a journal entry');
        lines = b.lines;
      } else {
        if (!b.amount || !b.cashBankId || !b.accountId) throw new BadRequestException('amount, cashBankId and accountId are required');
        const cb = await tx.account.findFirst({ where: { id: b.cashBankId, OR: [{ isCash: true }, { isBank: true }] } });
        if (!cb) throw new BadRequestException('cashBankId: must be a cash or bank account');
        const other = await tx.account.findUniqueOrThrow({ where: { id: b.accountId }, include: { group: true } });
        if (b.cashBankId === b.accountId) throw new BadRequestException('Both sides are the same account');
        const cust = other.systemKey === 'RECEIVABLE' ? b.customerId : undefined;
        if (other.systemKey === 'RECEIVABLE') {
          if (!cust) throw new BadRequestException('customerId: required for the customers account');
          await tx.customer.findFirstOrThrow({ where: { id: cust, organizationId: me.organizationId } });
        }
        if (b.type === 'CONTRA' && !(other.isCash || other.isBank)) throw new BadRequestException('Contra moves money between cash and bank accounts only');
        if (b.type === 'EXPENSE' && other.group.type !== 'EXPENSE') throw new BadRequestException('accountId: must be an expense account');
        const amt = b.amount;
        // RECEIPT: money in. PAYMENT, EXPENSE: money out. CONTRA: from the first account into the second.
        lines = b.type === 'RECEIPT'
          ? [{ accountId: b.cashBankId, debit: amt }, { accountId: b.accountId, customerId: cust, credit: amt }]
          : b.type === 'CONTRA'
            ? [{ accountId: b.accountId, debit: amt }, { accountId: b.cashBankId, credit: amt }]
            : [{ accountId: b.accountId, customerId: cust, debit: amt }, { accountId: b.cashBankId, credit: amt }];
      }
      const e = await this.books.post(tx, { type: b.type, date: toDate(b.date), narration: b.narration, userId: me.userId, locationId, refType: 'VOUCHER', lines });
      await audit(tx, { userId: me.userId, action: `VOUCHER_${b.type}`, entity: 'journal_entry', entityId: e.id, newValue: json(e), ip: req.ip });
      return { id: e.id, number: e.number };
    });
  }

  @Post('vouchers/:id/reverse')
  @Require('accounts', 'approve')
  reverse(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.strictObject({ reason: z.string().trim().min(3).max(300) }))) b: { reason: string }, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const e = await tx.journalEntry.findFirst({ where: { id, financialYear: { organizationId: me.organizationId } }, include: { lines: true, reversedBy: true } });
      if (!e) throw new NotFoundException('Voucher not found');
      if (e.type === 'REVERSAL' || e.reversedBy) throw new BadRequestException('Already reversed or is itself a reversal');
      if (e.refType && e.refType !== 'VOUCHER') throw new BadRequestException('This entry belongs to an invoice, return or stock document. Cancel that document instead.');
      const r = await this.books.post(tx, {
        type: 'REVERSAL', date: toDate(today()), narration: `Reversal of ${e.number}: ${b.reason}`, userId: me.userId, locationId: e.locationId,
        refType: 'VOUCHER', reversalOfId: e.id,
        lines: e.lines.map((l) => ({ accountId: l.accountId, customerId: l.customerId, debit: Number(l.credit), credit: Number(l.debit) })),
      });
      await audit(tx, { userId: me.userId, action: 'VOUCHER_REVERSE', entity: 'journal_entry', entityId: e.id, newValue: json({ reversal: r.number, reason: b.reason }), ip: req.ip });
      return { id: r.id, number: r.number };
    });
  }

  @Post('opening-balances')
  @Require('accounts', 'approve')
  opening(@Body(new ZodPipe(openingBody)) b: z.infer<typeof openingBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const eq = await this.books.accountId(tx, 'OPENING_EQUITY');
      const lines: Line[] = [];
      for (const l of b.lines) {
        if (!((l.debit ?? 0) > 0) === !((l.credit ?? 0) > 0)) throw new BadRequestException('Each line needs either a debit or a credit');
        if (l.accountId === eq) throw new BadRequestException('Opening balance equity is calculated automatically');
        lines.push({ ...l, dueDate: l.customerId ? toDate(b.date) : null });
      }
      const d = lines.reduce((s, l) => s + paise(l.debit ?? 0), 0);
      const c = lines.reduce((s, l) => s + paise(l.credit ?? 0), 0);
      if (d > c) lines.push({ accountId: eq, credit: (d - c) / 100 }); else if (c > d) lines.push({ accountId: eq, debit: (c - d) / 100 });
      const e = await this.books.post(tx, { type: 'OPENING', date: toDate(b.date), narration: 'Opening balances', userId: me.userId, refType: 'VOUCHER', lines });
      await audit(tx, { userId: me.userId, action: 'OPENING_BALANCES', entity: 'journal_entry', entityId: e.id, newValue: json({ number: e.number, lines: b.lines.length }), ip: req.ip });
      return { id: e.id, number: e.number };
    });
  }

  // ── Customer outstanding ──
  @Get('outstanding')
  @Require('credit', 'view')
  async outstanding(@CurrentUser() me: Principal) {
    const customers = await this.prisma.customer.findMany({ where: { organizationId: me.organizationId, isActive: true }, orderBy: { name: 'asc' } });
    const m = await this.books.outstanding(this.prisma, toDate(today()));
    return customers.map((c) => {
      const o = m.get(c.id);
      return { id: c.id, customer: c.name, creditLimit: Number(c.creditLimit), creditDays: c.creditDays, outstanding: o?.balance ?? 0, overdue: o?.overdue ?? 0,
        available: Math.max(0, Number(c.creditLimit) - (o?.balance ?? 0)), current: o?.current ?? 0, d1_30: o?.d1_30 ?? 0, d31_60: o?.d31_60 ?? 0, d61_90: o?.d61_90 ?? 0, d90p: o?.d90p ?? 0 };
    }).filter((r) => r.outstanding !== 0 || r.creditLimit > 0);
  }

  // ── Reports ──
  @Get('reports/trial-balance')
  @Require('accounts', 'view')
  async trialBalance(@Query(new ZodPipe(range)) q: z.infer<typeof range>, @CurrentUser() me: Principal) {
    const to = toDate(q.to ?? today()); const loc = scopeLoc(me);
    const rows = await this.prisma.$queryRaw<{ code: string; name: string; type: string; d: bigint; c: bigint }[]>`
      SELECT a.code, a.name, g.type::text AS type, COALESCE(SUM(l.debit*100),0)::bigint AS d, COALESCE(SUM(l.credit*100),0)::bigint AS c
      FROM accounts a JOIN account_groups g ON g.id = a.group_id
      LEFT JOIN (SELECT jl.* FROM journal_lines jl JOIN journal_entries e ON e.id = jl.entry_id
                 WHERE e.entry_date <= ${to}::date AND (${loc ?? null}::uuid IS NULL OR e.location_id = ${loc ?? null}::uuid)) l ON l.account_id = a.id
      GROUP BY a.code, a.name, g.type ORDER BY a.code`;
    const out = rows.map((r) => { const net = Number(r.d) - Number(r.c); return { code: r.code, account: r.name, type: r.type, debit: net > 0 ? net / 100 : 0, credit: net < 0 ? -net / 100 : 0 }; }).filter((r) => r.debit || r.credit);
    return { rows: out, totalDebit: out.reduce((s, r) => s + paise(r.debit), 0) / 100, totalCredit: out.reduce((s, r) => s + paise(r.credit), 0) / 100 };
  }

  @Get('reports/ledger')
  @Require('accounts', 'view')
  async ledger(@Query(new ZodPipe(range)) q: z.infer<typeof range>, @CurrentUser() me: Principal) {
    if (!q.accountId) throw new BadRequestException('accountId: required');
    const loc = scopeLoc(me);
    const acc = await this.prisma.account.findUniqueOrThrow({ where: { id: q.accountId }, include: { group: true } });
    const debitNature = acc.group.type === 'ASSET' || acc.group.type === 'EXPENSE';
    const base = { accountId: q.accountId, ...(q.customerId ? { customerId: q.customerId } : {}), entry: { financialYear: { organizationId: me.organizationId }, ...(loc ? { locationId: loc } : {}) } };
    const before = q.from ? await this.prisma.journalLine.aggregate({ where: { ...base, entry: { ...base.entry, entryDate: { lt: toDate(q.from) } } }, _sum: { debit: true, credit: true } }) : null;
    const lines = await this.prisma.journalLine.findMany({
      where: { ...base, entry: { ...base.entry, entryDate: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) } } },
      include: { entry: true, customer: { select: { name: true } } }, orderBy: [{ entry: { entryDate: 'asc' } }, { entry: { number: 'asc' } }], take: 2000,
    });
    let bal = paise(before?._sum.debit ?? 0) - paise(before?._sum.credit ?? 0);
    const opening = bal;
    const rows = lines.map((l) => { bal += paise(l.debit) - paise(l.credit); const v = debitNature ? bal : -bal;
      return { id: l.id, date: fmtDate(l.entry.entryDate), voucher: l.entry.number, particulars: l.customer?.name ?? l.entry.narration, debit: Number(l.debit), credit: Number(l.credit), balance: v / 100 }; });
    return { account: `${acc.code} ${acc.name}`, opening: (debitNature ? opening : -opening) / 100, rows, closing: (debitNature ? bal : -bal) / 100 };
  }

  @Get('reports/day-book')
  @Require('accounts', 'view')
  async dayBook(@Query(new ZodPipe(range)) q: z.infer<typeof range>, @CurrentUser() me: Principal) {
    const day = q.from ?? today();
    return this.vouchers({ from: day, to: q.to ?? day }, me);
  }

  @Get('reports/profit-loss')
  @Require('accounts', 'view')
  async profitLoss(@Query(new ZodPipe(range)) q: z.infer<typeof range>, @CurrentUser() me: Principal) {
    const from = toDate(q.from ?? `${today().slice(0, 4)}-04-01`); const to = toDate(q.to ?? today()); const loc = scopeLoc(me);
    const rows = await this.prisma.$queryRaw<{ code: string; name: string; type: string; d: bigint; c: bigint }[]>`
      SELECT a.code, a.name, g.type::text AS type, SUM(l.debit*100)::bigint AS d, SUM(l.credit*100)::bigint AS c
      FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id JOIN account_groups g ON g.id = a.group_id
      WHERE g.type IN ('INCOME','EXPENSE') AND e.entry_date BETWEEN ${from}::date AND ${to}::date
        AND (${loc ?? null}::uuid IS NULL OR e.location_id = ${loc ?? null}::uuid)
      GROUP BY a.code, a.name, g.type ORDER BY a.code`;
    const income = rows.filter((r) => r.type === 'INCOME').map((r) => ({ code: r.code, account: r.name, amount: rup(r.c) - rup(r.d) }));
    const expense = rows.filter((r) => r.type === 'EXPENSE').map((r) => ({ code: r.code, account: r.name, amount: rup(r.d) - rup(r.c) }));
    const ti = income.reduce((s, r) => s + paise(r.amount), 0) / 100; const te = expense.reduce((s, r) => s + paise(r.amount), 0) / 100;
    return { from: fmtDate(from), to: fmtDate(to), income, expense, totalIncome: ti, totalExpense: te, profit: Math.round((ti - te) * 100) / 100 };
  }

  @Get('reports/balance-sheet')
  @Require('accounts', 'view')
  async balanceSheet(@Query(new ZodPipe(range)) q: z.infer<typeof range>, @CurrentUser() me: Principal) {
    const tb = await this.trialBalance({ to: q.to }, me);
    const side = (t: string, sign: 1 | -1) => tb.rows.filter((r) => r.type === t).map((r) => ({ code: r.code, account: r.account, amount: sign * (r.debit - r.credit) }));
    const assets = side('ASSET', 1), liabilities = side('LIABILITY', -1), equity = side('EQUITY', -1);
    const profit = tb.rows.filter((r) => r.type === 'INCOME').reduce((s, r) => s + paise(r.credit - r.debit), 0) - tb.rows.filter((r) => r.type === 'EXPENSE').reduce((s, r) => s + paise(r.debit - r.credit), 0);
    const sum = (a: { amount: number }[]) => a.reduce((s, r) => s + paise(r.amount), 0);
    const ta = sum(assets) / 100, tl = (sum(liabilities) + sum(equity) + profit) / 100;
    return { asOf: q.to ?? today(), assets, liabilities, equity, profitToDate: profit / 100, totalAssets: ta, totalLiabilitiesAndEquity: tl, difference: Math.round((ta - tl) * 100) / 100 };
  }
}
