import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { JournalService, type Line } from '../accounting/journal.service';
import { audit } from '../audit/audit';
import { CurrentUser, type Principal, Require } from '../auth/decorators';
import { assertNotFuture, fmtDate, isoDate, today, toDate } from '../common/dates';
import { json } from '../common/json';
import { ZodPipe } from '../common/zod.pipe';
import { orderNo } from '../orders/orders.controller';
import { syncOrderStatus } from '../orders/dispatch.controller';
import { PrismaService } from '../prisma/prisma.service';
import { StockService } from '../stock/stock.service';
import { amountInWords, lineTax, sumTax, toPaise, toRupees } from './gst';

const NO_LOCATION = '00000000-0000-0000-0000-000000000000';
const createBody = z.strictObject({ dispatchId: z.uuid(), invoiceDate: isoDate.optional() });
const narrationBody = z.strictObject({ narration: z.string().trim().max(1000) });
const cancelBody = z.strictObject({ reason: z.string().trim().min(5).max(500) });
const noteBody = z.strictObject({
  invoiceId: z.uuid(), noteDate: isoDate, reason: z.string().trim().min(5).max(500), restock: z.boolean(), restockLocationId: z.uuid().optional(),
  lines: z.array(z.strictObject({ invoiceLineId: z.uuid(), bags: z.coerce.number().int().min(1).max(100_000) })).min(1).max(50),
});
const rangeQ = z.object({ from: isoDate.optional(), to: isoDate.optional() });

@Controller('invoices')
export class InvoicesController {
  constructor(private readonly prisma: PrismaService, private readonly books: JournalService, private readonly stock: StockService) {}

  private scope(me: Principal): Prisma.InvoiceWhereInput {
    const base: Prisma.InvoiceWhereInput = { customer: { organizationId: me.organizationId } };
    if (me.role === 'Outlet Manager') return { ...base, locationId: me.locationId ?? NO_LOCATION };
    if (me.role === 'Sales Executive') return { ...base, customer: { organizationId: me.organizationId, assignedExecutiveId: me.employeeId ?? NO_LOCATION } };
    return base;
  }

  @Get()
  @Require('invoices', 'view')
  async list(@CurrentUser() me: Principal) {
    const rows = await this.prisma.invoice.findMany({ where: this.scope(me), include: { order: { select: { number: true } } }, orderBy: { createdAt: 'desc' }, take: 500 });
    return rows.map((i) => ({ id: i.id, number: i.number, date: fmtDate(i.invoiceDate), customer: i.customerName, order: orderNo(i.order.number), taxable: Number(i.taxable), tax: Number(i.cgst) + Number(i.sgst) + Number(i.igst), total: Number(i.total), docType: i.docType, status: i.status }));
  }

  /** Everything the printed invoice needs, from the stored snapshot. */
  async fullInvoice(me: Principal, id: string) {
    const i = await this.prisma.invoice.findFirst({ where: { id, ...this.scope(me) }, include: { lines: { orderBy: { id: 'asc' } }, creditNotes: { select: { number: true, total: true } }, dispatch: true, order: { select: { number: true } } } });
    if (!i) throw new NotFoundException('Invoice not found');
    const company = await this.prisma.organization.findUniqueOrThrow({ where: { id: me.organizationId } });
    const loc = await this.prisma.location.findUniqueOrThrow({ where: { id: i.locationId } });
    return {
      id: i.id, number: i.number, docType: i.docType, status: i.status, date: fmtDate(i.invoiceDate), dueDate: fmtDate(i.dueDate), order: orderNo(i.order.number),
      supplier: { name: company.name, address: loc.address, gstin: i.supplierGstin, stateCode: i.supplierStateCode },
      customer: { name: i.customerName, address: i.customerAddress, gstin: i.customerGstin }, placeOfSupply: i.placeOfSupply, intraState: i.supplierStateCode === i.placeOfSupply,
      vehicleNo: i.dispatch.vehicleNo, narration: i.narration,
      lines: i.lines.map((l) => ({ id: l.id, description: l.description, hsn: l.hsnCode, bags: l.bags, rate: Number(l.rate), gstRate: Number(l.gstRate), taxable: Number(l.taxable), cgst: Number(l.cgst), sgst: Number(l.sgst), igst: Number(l.igst) })),
      taxable: Number(i.taxable), cgst: Number(i.cgst), sgst: Number(i.sgst), igst: Number(i.igst), roundOff: Number(i.roundOff), total: Number(i.total),
      amountInWords: amountInWords(toPaise(Number(i.total))), cancelReason: i.cancelReason, creditNotes: i.creditNotes.map((c) => ({ number: c.number, total: Number(c.total) })),
    };
  }

  @Get('reports/gst')
  @Require('invoices', 'view')
  async gst(@Query(new ZodPipe(rangeQ)) q: z.infer<typeof rangeQ>, @CurrentUser() me: Principal) {
    const from = toDate(q.from ?? `${today().slice(0, 8)}01`), to = toDate(q.to ?? today());
    const inv = await this.prisma.invoiceLine.findMany({ where: { invoice: { ...this.scope(me), status: 'ISSUED', invoiceDate: { gte: from, lte: to } } }, include: { invoice: { select: { placeOfSupply: true, supplierStateCode: true } } } });
    const cn = await this.prisma.creditNoteLine.findMany({ where: { creditNote: { invoice: this.scope(me), noteDate: { gte: from, lte: to } } }, include: { invoiceLine: { select: { hsnCode: true, gstRate: true } } } });
    const key = new Map<string, { hsn: string; gstRate: number; bags: number; taxable: number; cgst: number; sgst: number; igst: number }>();
    const add = (hsn: string, rate: number, sign: 1 | -1, bags: number, t: { taxable: Prisma.Decimal; cgst: Prisma.Decimal; sgst: Prisma.Decimal; igst: Prisma.Decimal }) => {
      const k = `${hsn}|${rate}`; const r = key.get(k) ?? { hsn, gstRate: rate, bags: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
      r.bags += sign * bags; r.taxable += sign * toPaise(Number(t.taxable)); r.cgst += sign * toPaise(Number(t.cgst)); r.sgst += sign * toPaise(Number(t.sgst)); r.igst += sign * toPaise(Number(t.igst)); key.set(k, r);
    };
    for (const l of inv) add(l.hsnCode, Number(l.gstRate), 1, l.bags, l);
    for (const l of cn) add(l.invoiceLine.hsnCode, Number(l.invoiceLine.gstRate), -1, l.bags, l);
    const rows = [...key.values()].map((r) => ({ ...r, taxable: toRupees(r.taxable), cgst: toRupees(r.cgst), sgst: toRupees(r.sgst), igst: toRupees(r.igst) }));
    const tot = rows.reduce((a, r) => ({ taxable: a.taxable + r.taxable, cgst: a.cgst + r.cgst, sgst: a.sgst + r.sgst, igst: a.igst + r.igst }), { taxable: 0, cgst: 0, sgst: 0, igst: 0 });
    return { from: fmtDate(from), to: fmtDate(to), note: 'Net of credit notes. This is a working summary for your CA, not a GST return.', rows, totals: { taxable: Math.round(tot.taxable * 100) / 100, cgst: Math.round(tot.cgst * 100) / 100, sgst: Math.round(tot.sgst * 100) / 100, igst: Math.round(tot.igst * 100) / 100 } };
  }

  @Get('credit-notes')
  @Require('invoices', 'view')
  async creditNotes(@CurrentUser() me: Principal) {
    const rows = await this.prisma.creditNote.findMany({ where: { invoice: this.scope(me) }, include: { invoice: { select: { number: true, customerName: true } } }, orderBy: { createdAt: 'desc' }, take: 500 });
    return rows.map((c) => ({ id: c.id, number: c.number, date: fmtDate(c.noteDate), invoice: c.invoice.number, customer: c.invoice.customerName, reason: c.reason, restock: c.restock ? 'Yes' : 'No', total: Number(c.total) }));
  }


  @Get(':id/pdf')
  @Require('invoices', 'view')
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Query('narration') showNarration: string | undefined, @CurrentUser() me: Principal, @Res() res: Response) {
    const i = await this.fullInvoice(me, id);
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((r) => doc.on('end', () => r(Buffer.concat(chunks))));
    const inr = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    doc.font('Helvetica-Bold').fontSize(15).text(i.docType === 'TAX_INVOICE' ? 'TAX INVOICE' : 'BILL OF SUPPLY', { align: 'center' });
    if (i.status === 'CANCELLED') doc.fontSize(12).fillColor('#b91c1c').text('CANCELLED', { align: 'center' }).fillColor('#000');
    doc.moveDown(0.5).fontSize(11).text(i.supplier.name).font('Helvetica').fontSize(9).text(i.supplier.address).text(`GSTIN: ${i.supplier.gstin ?? 'Not registered'}   State code: ${i.supplier.stateCode}`);
    doc.moveDown(0.5).text(`Invoice no: ${i.number}`).text(`Date: ${i.date}    Due: ${i.dueDate}`).text(`Order: ${i.order}    Vehicle: ${i.vehicleNo}`);
    doc.moveDown(0.5).font('Helvetica-Bold').text('Bill to').font('Helvetica').text(i.customer.name).text(i.customer.address).text(`GSTIN: ${i.customer.gstin ?? 'Unregistered'}   Place of supply: ${i.placeOfSupply}`);
    doc.moveDown();
    const cols = [36, 190, 245, 285, 335, 400, 460, 510];
    const head = ['Description', 'HSN', 'Bags', 'Rate', 'Taxable', i.intraState ? 'CGST+SGST' : 'IGST', 'GST %'];
    doc.font('Helvetica-Bold'); let y = doc.y; head.forEach((h, k) => doc.text(h, cols[k], y, { width: cols[k + 1] - cols[k] - 4 }));
    doc.font('Helvetica'); y += 16;
    for (const l of i.lines) {
      const row = [l.description, l.hsn, String(l.bags), inr(l.rate), inr(l.taxable), inr(l.cgst + l.sgst + l.igst), String(l.gstRate)];
      row.forEach((t, k) => doc.text(t, cols[k], y, { width: cols[k + 1] - cols[k] - 4 })); y += 16;
    }
    doc.y = y + 8; doc.x = 36;
    const line = (a: string, b: string) => { const yy = doc.y; doc.text(a, 330, yy, { width: 120 }); doc.text(b, 450, yy, { width: 100, align: 'right' }); doc.moveDown(0.3); };
    line('Taxable value', inr(i.taxable));
    if (i.intraState) { line('CGST', inr(i.cgst)); line('SGST', inr(i.sgst)); } else line('IGST', inr(i.igst));
    if (i.roundOff) line('Round off', inr(i.roundOff));
    doc.font('Helvetica-Bold'); line('Total', `Rs ${inr(i.total)}`); doc.font('Helvetica');
    doc.x = 36; doc.moveDown().text(i.amountInWords);
    if (i.narration && showNarration !== '0') doc.moveDown().font('Helvetica-Bold').text('Narration: ', { continued: true }).font('Helvetica').text(i.narration);
    if (i.status === 'CANCELLED') doc.moveDown().text(`Cancelled: ${i.cancelReason}`);
    doc.moveDown(2).fontSize(8).text('This is a computer generated document.');
    doc.end();
    const buf = await done;
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${i.number.replace(/\//g, '-')}.pdf"`, 'Content-Length': String(buf.length) }).end(buf);
  }

  @Get(':id')
  @Require('invoices', 'view')
  one(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: Principal) { return this.fullInvoice(me, id); }

  @Post()
  @Require('invoices', 'create')
  create(@Body(new ZodPipe(createBody)) b: z.infer<typeof createBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    const date = b.invoiceDate ?? today();
    assertNotFuture(date);
    return this.prisma.$transaction(async (tx) => {
      const d = await tx.dispatch.findFirst({ where: { id: b.dispatchId, ...(me.role === 'Outlet Manager' ? { locationId: me.locationId ?? NO_LOCATION } : {}), order: { customer: { organizationId: me.organizationId } } },
        include: { lines: { include: { orderLine: { include: { product: true } } } }, order: { include: { customer: true } }, location: true, invoices: { where: { status: 'ISSUED' } } } });
      if (!d) throw new NotFoundException('Dispatch not found');
      if (d.invoices.length) throw new BadRequestException('This dispatch already has an invoice');
      const org = await tx.organization.findUniqueOrThrow({ where: { id: me.organizationId } });
      const c = d.order.customer;
      const supplierState = d.location.stateCode; const supplierGstin = d.location.gstin ?? org.gstin;
      const intra = supplierState === c.stateCode;
      const items = d.lines.map((l) => ({ l, bags: l.deliveredBags ?? l.bags })).filter((x) => x.bags > 0);
      if (!items.length) throw new BadRequestException('Nothing was delivered on this dispatch');
      if (items.some((x) => x.l.orderLine.approvedRate === null)) throw new BadRequestException('The order has no approved rates');
      const calc = items.map((x) => ({ ...x, t: lineTax(x.bags, toPaise(Number(x.l.orderLine.approvedRate)), Number(x.l.orderLine.product.gstRate), intra) }));
      const tot = sumTax(calc.map((x) => x.t));
      const due = new Date(toDate(date).getTime() + c.creditDays * 86400000);
      const R = await this.books.accountId(tx, 'RECEIVABLE');
      const lines: Line[] = [
        { accountId: R, customerId: c.id, debit: toRupees(tot.total), dueDate: due },
        { accountId: await this.books.accountId(tx, 'SALES'), credit: toRupees(tot.taxable) },
      ];
      if (tot.cgst) lines.push({ accountId: await this.books.accountId(tx, 'CGST_OUT'), credit: toRupees(tot.cgst) });
      if (tot.sgst) lines.push({ accountId: await this.books.accountId(tx, 'SGST_OUT'), credit: toRupees(tot.sgst) });
      if (tot.igst) lines.push({ accountId: await this.books.accountId(tx, 'IGST_OUT'), credit: toRupees(tot.igst) });
      if (tot.roundOff > 0) lines.push({ accountId: await this.books.accountId(tx, 'ROUND_OFF'), credit: toRupees(tot.roundOff) });
      if (tot.roundOff < 0) lines.push({ accountId: await this.books.accountId(tx, 'ROUND_OFF'), debit: toRupees(-tot.roundOff) });
      // Cost of the goods sold, at weighted average cost (skipped for products with no known cost).
      let cogs = 0;
      for (const x of calc) { const cost = await this.books.avgCost(tx, x.l.orderLine.productId); if (cost) cogs += Math.round(x.bags * cost * 100); }
      if (cogs > 0) {
        lines.push({ accountId: await this.books.accountId(tx, 'COGS'), debit: toRupees(cogs) }, { accountId: await this.books.accountId(tx, 'INVENTORY'), credit: toRupees(cogs) });
      }
      const je = await this.books.post(tx, { type: 'SALES_INVOICE', date: toDate(date), narration: `Sale to ${c.businessName} (${orderNo(d.order.number)})`, userId: me.userId, locationId: d.locationId, refType: 'INVOICE', lines });
      const inv = await tx.invoice.create({
        data: {
          number: je.number, docType: tot.cgst + tot.sgst + tot.igst > 0 ? 'TAX_INVOICE' : 'BILL_OF_SUPPLY', orderId: d.orderId, dispatchId: d.id, customerId: c.id, locationId: d.locationId,
          invoiceDate: toDate(date), dueDate: due, supplierStateCode: supplierState, supplierGstin, placeOfSupply: c.stateCode, customerGstin: c.gstin, customerName: c.businessName, narration: d.order.notes,
          customerAddress: `${c.address}, ${c.district}`, taxable: toRupees(tot.taxable), cgst: toRupees(tot.cgst), sgst: toRupees(tot.sgst), igst: toRupees(tot.igst),
          roundOff: toRupees(tot.roundOff), total: toRupees(tot.total), journalEntryId: je.id, createdById: me.userId,
          lines: { create: calc.map((x) => ({ productId: x.l.orderLine.productId, description: x.l.orderLine.product.name, hsnCode: x.l.orderLine.product.hsnCode, bags: x.bags, rate: Number(x.l.orderLine.approvedRate), gstRate: Number(x.l.orderLine.product.gstRate), taxable: toRupees(x.t.taxable), cgst: toRupees(x.t.cgst), sgst: toRupees(x.t.sgst), igst: toRupees(x.t.igst) })) },
        },
      });
      // Order moves to Invoiced once it is fully dispatched and every dispatch is invoiced.
      const open = await tx.dispatch.count({ where: { orderId: d.orderId, invoices: { none: { status: 'ISSUED' } } } });
      const status = await syncOrderStatus(tx, d.orderId);
      if (open === 0 && status === 'DISPATCHED') {
        await tx.order.update({ where: { id: d.orderId }, data: { status: 'INVOICED' } });
        await tx.orderEvent.create({ data: { orderId: d.orderId, userId: me.userId, action: 'INVOICED', fromStatus: 'DISPATCHED', toStatus: 'INVOICED', note: inv.number } });
      } else await tx.orderEvent.create({ data: { orderId: d.orderId, userId: me.userId, action: 'INVOICE_RAISED', fromStatus: null, toStatus: null, note: inv.number } });
      await audit(tx, { userId: me.userId, action: 'INVOICE_CREATE', entity: 'invoice', entityId: inv.id, newValue: json({ number: inv.number, total: inv.total }), ip: req.ip });
      return { id: inv.id, number: inv.number, total: Number(inv.total) };
    });
  }

  /** Narration is plain text outside the financial figures, so it stays editable on an issued invoice. Every change is logged. */
  @Patch(':id/narration')
  @Require('invoices', 'create')
  editNarration(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(narrationBody)) b: { narration: string }, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const i = await tx.invoice.findFirst({ where: { id, ...this.scope(me) } });
      if (!i) throw new NotFoundException('Invoice not found');
      if (i.status === 'CANCELLED') throw new BadRequestException('A cancelled invoice cannot change');
      const next = b.narration || null;
      await tx.invoice.update({ where: { id }, data: { narration: next } });
      await audit(tx, { userId: me.userId, action: 'INVOICE_NARRATION', entity: 'invoice', entityId: id, oldValue: json({ narration: i.narration }), newValue: json({ narration: next }), ip: req.ip });
      return { narration: next };
    });
  }

  @Post(':id/cancel')
  @Require('invoices', 'approve')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(cancelBody)) b: { reason: string }, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const i = await tx.invoice.findFirst({ where: { id, ...this.scope(me) }, include: { creditNotes: true } });
      if (!i) throw new NotFoundException('Invoice not found');
      if (i.status === 'CANCELLED') throw new BadRequestException('Already cancelled');
      if (i.creditNotes.length) throw new BadRequestException('A credit note exists against this invoice. Cancelling is not possible.');
      const je = await tx.journalEntry.findUniqueOrThrow({ where: { id: i.journalEntryId }, include: { lines: true } });
      await this.books.post(tx, { type: 'REVERSAL', date: toDate(today()), narration: `Cancellation of ${i.number}: ${b.reason}`, userId: me.userId, locationId: i.locationId, refType: 'INVOICE', reversalOfId: je.id,
        lines: je.lines.map((l) => ({ accountId: l.accountId, customerId: l.customerId, debit: Number(l.credit), credit: Number(l.debit) })) });
      await tx.invoice.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: b.reason, cancelledAt: new Date() } });
      const order = await tx.order.findUniqueOrThrow({ where: { id: i.orderId } });
      if (order.status === 'INVOICED') await tx.order.update({ where: { id: order.id }, data: { status: 'DISPATCHED' } });
      await tx.orderEvent.create({ data: { orderId: i.orderId, userId: me.userId, action: 'INVOICE_CANCELLED', fromStatus: null, toStatus: null, note: `${i.number}: ${b.reason}` } });
      await audit(tx, { userId: me.userId, action: 'INVOICE_CANCEL', entity: 'invoice', entityId: id, newValue: json({ reason: b.reason }), ip: req.ip });
      return { status: 'CANCELLED' };
    });
  }

  /** Sales return: reduces what the customer owes, reverses the tax, and optionally puts the bags back in stock. */
  @Post('credit-notes')
  @Require('invoices', 'approve')
  createNote(@Body(new ZodPipe(noteBody)) b: z.infer<typeof noteBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    assertNotFuture(b.noteDate);
    return this.prisma.$transaction(async (tx) => {
      const i = await tx.invoice.findFirst({ where: { id: b.invoiceId, ...this.scope(me) }, include: { lines: { include: { creditLines: true } } } });
      if (!i) throw new NotFoundException('Invoice not found');
      if (i.status !== 'ISSUED') throw new BadRequestException('This invoice is cancelled');
      if (b.noteDate < fmtDate(i.invoiceDate)) throw new BadRequestException('noteDate: cannot be before the invoice date');
      if (b.restock && !b.restockLocationId) throw new BadRequestException('restockLocationId: required when the goods come back');
      if (b.restockLocationId) await tx.location.findFirstOrThrow({ where: { id: b.restockLocationId, organizationId: me.organizationId, isActive: true } });
      if (new Set(b.lines.map((l) => l.invoiceLineId)).size !== b.lines.length) throw new BadRequestException('A line appears twice');
      const intra = i.supplierStateCode === i.placeOfSupply;
      const calc = b.lines.map((l) => {
        const line = i.lines.find((x) => x.id === l.invoiceLineId);
        if (!line) throw new BadRequestException('A line does not belong to this invoice');
        const returned = line.creditLines.reduce((s, c) => s + c.bags, 0);
        if (l.bags > line.bags - returned) throw new BadRequestException(`Cannot return more than was invoiced (${line.bags}, already returned ${returned})`);
        return { line, bags: l.bags, t: lineTax(l.bags, toPaise(Number(line.rate)), Number(line.gstRate), intra) };
      });
      const tot = sumTax(calc.map((x) => x.t));
      const lines: Line[] = [{ accountId: await this.books.accountId(tx, 'SALES_RETURNS'), debit: toRupees(tot.taxable) }];
      if (tot.cgst) lines.push({ accountId: await this.books.accountId(tx, 'CGST_OUT'), debit: toRupees(tot.cgst) });
      if (tot.sgst) lines.push({ accountId: await this.books.accountId(tx, 'SGST_OUT'), debit: toRupees(tot.sgst) });
      if (tot.igst) lines.push({ accountId: await this.books.accountId(tx, 'IGST_OUT'), debit: toRupees(tot.igst) });
      if (tot.roundOff < 0) lines.push({ accountId: await this.books.accountId(tx, 'ROUND_OFF'), debit: toRupees(-tot.roundOff) });
      if (tot.roundOff > 0) lines.push({ accountId: await this.books.accountId(tx, 'ROUND_OFF'), credit: toRupees(tot.roundOff) });
      lines.push({ accountId: await this.books.accountId(tx, 'RECEIVABLE'), customerId: i.customerId, credit: toRupees(tot.total), dueDate: toDate(b.noteDate) });
      if (b.restock) {
        let cogs = 0;
        for (const x of calc) { const cost = await this.books.avgCost(tx, x.line.productId); if (cost) cogs += Math.round(x.bags * cost * 100); }
        if (cogs > 0) lines.push({ accountId: await this.books.accountId(tx, 'INVENTORY'), debit: toRupees(cogs) }, { accountId: await this.books.accountId(tx, 'COGS'), credit: toRupees(cogs) });
      }
      const je = await this.books.post(tx, { type: 'CREDIT_NOTE', date: toDate(b.noteDate), narration: `Credit note against ${i.number}: ${b.reason}`, userId: me.userId, locationId: i.locationId, refType: 'CREDIT_NOTE', lines });
      const note = await tx.creditNote.create({
        data: { number: je.number, invoiceId: i.id, noteDate: toDate(b.noteDate), reason: b.reason, restock: b.restock, restockLocationId: b.restockLocationId ?? null,
          taxable: toRupees(tot.taxable), cgst: toRupees(tot.cgst), sgst: toRupees(tot.sgst), igst: toRupees(tot.igst), roundOff: toRupees(tot.roundOff), total: toRupees(tot.total), journalEntryId: je.id, createdById: me.userId,
          lines: { create: calc.map((x) => ({ invoiceLineId: x.line.id, bags: x.bags, taxable: toRupees(x.t.taxable), cgst: toRupees(x.t.cgst), sgst: toRupees(x.t.sgst), igst: toRupees(x.t.igst) })) } },
      });
      if (b.restock) for (const x of calc) await this.stock.post(tx, { locationId: b.restockLocationId!, productId: x.line.productId, bags: x.bags, type: 'SALES_RETURN', postingDate: toDate(b.noteDate), refType: 'CREDIT_NOTE', refId: note.id, userId: me.userId, note: b.reason });
      await audit(tx, { userId: me.userId, action: 'CREDIT_NOTE_CREATE', entity: 'credit_note', entityId: note.id, newValue: json({ number: note.number, total: note.total, restock: b.restock }), ip: req.ip });
      return { id: note.id, number: note.number, total: Number(note.total) };
    });
  }
}
