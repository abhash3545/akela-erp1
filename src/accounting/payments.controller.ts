import { BadRequestException, Body, Controller, ForbiddenException, Get, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, type Principal, Require } from '../auth/decorators';
import { assertNotFuture, fmtDate, isoDate, toDate } from '../common/dates';
import { json } from '../common/json';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { JournalService } from './journal.service';

const NONE = '00000000-0000-0000-0000-000000000000';
const receiptBody = z.strictObject({
  customerId: z.uuid(), date: isoDate, amount: z.coerce.number().positive().max(100_000_000).multipleOf(0.01),
  mode: z.enum(['Cash', 'Bank transfer', 'UPI', 'Cheque']), cashBankId: z.uuid(), reference: z.string().trim().max(100).optional(),
});

/** Money received from a customer. Always lands on the customer's account, so outstanding and ageing update at once. */
@Controller('payments')
export class PaymentsController {
  constructor(private readonly prisma: PrismaService, private readonly books: JournalService) {}

  @Get('receipts')
  @Require('payments', 'view')
  async list(@CurrentUser() me: Principal) {
    const loc = me.role === 'Outlet Manager' ? (me.locationId ?? NONE) : undefined;
    const rows = await this.prisma.journalLine.findMany({
      where: { customerId: { not: null }, credit: { gt: 0 }, entry: { type: 'RECEIPT', financialYear: { organizationId: me.organizationId }, ...(loc ? { locationId: loc } : {}) } },
      include: { entry: true, customer: { select: { businessName: true } } }, orderBy: [{ entry: { entryDate: 'desc' } }, { entry: { number: 'desc' } }], take: 500,
    });
    return rows.map((l) => ({ id: l.id, number: l.entry.number, date: fmtDate(l.entry.entryDate), customer: l.customer!.businessName, mode: l.memo ?? '', narration: l.entry.narration, amount: Number(l.credit) }));
  }

  @Post('receipts')
  @Require('payments', 'create')
  create(@Body(new ZodPipe(receiptBody)) b: z.infer<typeof receiptBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    assertNotFuture(b.date);
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.customer.findFirst({ where: { id: b.customerId, organizationId: me.organizationId } });
      if (!c) throw new BadRequestException('customerId: not found');
      if (me.role === 'Outlet Manager' && c.locationId !== me.locationId) throw new ForbiddenException('This customer belongs to another outlet');
      const cb = await tx.account.findFirst({ where: { id: b.cashBankId, OR: [{ isCash: true }, { isBank: true }] } });
      if (!cb) throw new BadRequestException('cashBankId: must be a cash or bank account');
      if ((b.mode === 'Cash') !== cb.isCash) throw new BadRequestException(b.mode === 'Cash' ? 'Cash must go into a cash account' : 'Choose a bank account for this mode');
      const e = await this.books.post(tx, {
        type: 'RECEIPT', date: toDate(b.date), narration: `Receipt from ${c.businessName} (${b.mode}${b.reference ? ' ' + b.reference : ''})`, userId: me.userId,
        locationId: me.role === 'Outlet Manager' ? me.locationId : null, refType: 'VOUCHER',
        lines: [{ accountId: cb.id, debit: b.amount }, { accountId: await this.books.accountId(tx, 'RECEIVABLE'), customerId: c.id, credit: b.amount, memo: b.mode }],
      });
      await audit(tx, { userId: me.userId, action: 'CUSTOMER_RECEIPT', entity: 'journal_entry', entityId: e.id, newValue: json({ number: e.number, amount: b.amount, customer: c.id }), ip: req.ip });
      return { id: e.id, number: e.number };
    });
  }
}
