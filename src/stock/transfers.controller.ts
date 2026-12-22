import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, type Principal, Require } from '../auth/decorators';
import { fmtDate, today, toDate } from '../common/dates';
import { json } from '../common/json';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { StockService } from './stock.service';

const createBody = z.strictObject({
  fromLocationId: z.uuid(),
  toLocationId: z.uuid(),
  note: z.string().trim().max(500).optional(),
  lines: z.array(z.strictObject({ productId: z.uuid(), bags: z.coerce.number().int().min(1).max(1_000_000) })).min(1).max(50),
});
const rejectBody = z.strictObject({ reason: z.string().trim().min(1).max(500) });
const receiveBody = z.strictObject({
  lines: z.array(z.strictObject({ lineId: z.uuid(), bagsReceived: z.coerce.number().int().min(0).max(1_000_000) })).min(1).max(50),
});

const include = {
  fromLocation: { select: { name: true } }, toLocation: { select: { name: true } },
  createdBy: { select: { employee: { select: { name: true } } } },
  lines: { include: { product: { select: { sku: true, name: true } } } },
} satisfies Prisma.StockTransferInclude;
type Row = Prisma.StockTransferGetPayload<{ include: typeof include }>;
const view = (t: Row) => ({
  id: t.id, number: `TR-${String(t.number).padStart(5, '0')}`, date: fmtDate(t.createdAt), from: t.fromLocation.name, to: t.toLocation.name,
  fromLocationId: t.fromLocationId, toLocationId: t.toLocationId, status: t.status, note: t.note, decisionNote: t.decisionNote, by: t.createdBy.employee.name,
  sentBags: t.lines.reduce((s, l) => s + l.bagsSent, 0),
  receivedBags: t.status === 'RECEIVED' ? t.lines.reduce((s, l) => s + (l.bagsReceived ?? 0), 0) : null,
  difference: t.status === 'RECEIVED' ? t.lines.reduce((s, l) => s + l.bagsSent - (l.bagsReceived ?? 0), 0) : null,
  lines: t.lines.map((l) => ({ id: l.id, productId: l.productId, sku: l.product.sku, product: l.product.name, bagsSent: l.bagsSent, bagsReceived: l.bagsReceived })),
});

@Controller('transfers')
export class TransfersController {
  constructor(private readonly prisma: PrismaService, private readonly stock: StockService) {}

  @Get()
  @Require('inventory', 'view')
  async list(@CurrentUser() me: Principal) {
    const own = me.role === 'Outlet Manager' ? { OR: [{ fromLocationId: me.locationId ?? '' }, { toLocationId: me.locationId ?? '' }] } : {};
    const rows = await this.prisma.stockTransfer.findMany({
      where: { fromLocation: { organizationId: me.organizationId }, ...own }, include, orderBy: { number: 'desc' }, take: 300,
    });
    return rows.map(view);
  }

  /** Step 1-4: the source creates and submits the transfer. */
  @Post()
  @Require('inventory', 'create')
  create(@Body(new ZodPipe(createBody)) b: z.infer<typeof createBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    if (b.fromLocationId === b.toLocationId) throw new BadRequestException('Source and destination must be different');
    if (new Set(b.lines.map((l) => l.productId)).size !== b.lines.length) throw new BadRequestException('Each product can appear only once');
    if (me.role === 'Outlet Manager' && b.fromLocationId !== me.locationId) throw new ForbiddenException('You can only send stock from your own outlet');
    return this.prisma.$transaction(async (tx) => {
      const places = await tx.location.count({ where: { id: { in: [b.fromLocationId, b.toLocationId] }, organizationId: me.organizationId, isActive: true } });
      if (places !== 2) throw new BadRequestException('Unknown or inactive location');
      const products = await tx.product.count({ where: { id: { in: b.lines.map((l) => l.productId) }, isActive: true } });
      if (products !== b.lines.length) throw new BadRequestException('Unknown or inactive product');
      const row = view(await tx.stockTransfer.create({
        data: { fromLocationId: b.fromLocationId, toLocationId: b.toLocationId, note: b.note, createdById: me.userId, lines: { create: b.lines.map((l) => ({ productId: l.productId, bagsSent: l.bags })) } },
        include,
      }));
      await audit(tx, { userId: me.userId, action: 'TRANSFER_SUBMITTED', entity: 'stock_transfer', entityId: row.id, newValue: json(row), ip: req.ip });
      return row;
    });
  }

  /** Step 5-6: an authorised person approves; the stock leaves the source. */
  @Post(':id/approve')
  @Require('inventory', 'approve')
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const t = await this.claim(tx, id, 'SUBMITTED', me, 'IN_TRANSIT');
      if (t.createdById === me.userId && !me.isOwner) throw new ForbiddenException('Someone else must approve your transfer');
      for (const l of t.lines) {
        await this.stock.post(tx, { locationId: t.fromLocationId, productId: l.productId, bags: -l.bagsSent, type: 'TRANSFER_OUT', postingDate: toDate(today()), refType: 'TRANSFER', refId: t.id, userId: me.userId });
      }
      await audit(tx, { userId: me.userId, action: 'TRANSFER_APPROVED', entity: 'stock_transfer', entityId: id, ip: req.ip });
      return view(await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include }));
    });
  }

  @Post(':id/reject')
  @Require('inventory', 'approve')
  reject(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(rejectBody)) b: z.infer<typeof rejectBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      await this.claim(tx, id, 'SUBMITTED', me, 'REJECTED', b.reason);
      await audit(tx, { userId: me.userId, action: 'TRANSFER_REJECTED', entity: 'stock_transfer', entityId: id, newValue: json(b), ip: req.ip });
      return view(await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include }));
    });
  }

  /** Step 7-9: the destination counts what arrived; differences are recorded and the transfer closes. */
  @Post(':id/receive')
  @Require('inventory', 'edit')
  receive(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(receiveBody)) b: z.infer<typeof receiveBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.stockTransfer.findFirstOrThrow({ where: { id, fromLocation: { organizationId: me.organizationId } }, include: { lines: true } });
      if (me.role === 'Outlet Manager' && found.toLocationId !== me.locationId) throw new ForbiddenException('Only the receiving outlet can receive this');
      const claimed = await tx.stockTransfer.updateMany({ where: { id, status: 'IN_TRANSIT' }, data: { status: 'RECEIVED', receivedById: me.userId, receivedAt: new Date() } });
      if (claimed.count !== 1) throw new ConflictException('This transfer is not waiting to be received');
      const given = new Map(b.lines.map((l) => [l.lineId, l.bagsReceived]));
      if (given.size !== b.lines.length || given.size !== found.lines.length || found.lines.some((l) => !given.has(l.id))) {
        throw new BadRequestException('Enter the received quantity for every line');
      }
      for (const l of found.lines) {
        const got = given.get(l.id)!;
        if (got > l.bagsSent) throw new BadRequestException('Received quantity cannot exceed the quantity sent');
        await tx.stockTransferLine.update({ where: { id: l.id }, data: { bagsReceived: got } });
        if (got > 0) await this.stock.post(tx, { locationId: found.toLocationId, productId: l.productId, bags: got, type: 'TRANSFER_IN', postingDate: toDate(today()), refType: 'TRANSFER', refId: id, userId: me.userId });
      }
      const after = view(await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include }));
      await audit(tx, { userId: me.userId, action: 'TRANSFER_RECEIVED', entity: 'stock_transfer', entityId: id, newValue: json({ difference: after.difference, lines: after.lines }), ip: req.ip });
      return after;
    });
  }

  /** Moves a transfer out of its expected state exactly once, even if two people click together. */
  private async claim(tx: Prisma.TransactionClient, id: string, from: 'SUBMITTED', me: Principal, to: 'IN_TRANSIT' | 'REJECTED', note?: string) {
    const t = await tx.stockTransfer.findFirstOrThrow({ where: { id, fromLocation: { organizationId: me.organizationId } }, include: { lines: true } });
    const done = await tx.stockTransfer.updateMany({ where: { id, status: from }, data: { status: to, decidedById: me.userId, decidedAt: new Date(), decisionNote: note } });
    if (done.count !== 1) throw new ConflictException('This transfer has already been dealt with');
    return t;
  }
}
