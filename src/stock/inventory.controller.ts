import { BadRequestException, Body, Controller, ForbiddenException, Get, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { audit } from '../audit/audit';
import { CurrentUser, type Principal, Require } from '../auth/decorators';
import { assertNotFuture, fmtDate, isoDate, toDate } from '../common/dates';
import { json } from '../common/json';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { JournalService } from '../accounting/journal.service';
import { StockService } from './stock.service';

const NO_LOCATION = '00000000-0000-0000-0000-000000000000';
/** Outlet managers see and change only their own outlet's stock. */
export const locationScope = (me: Principal): { locationId?: string } =>
  me.role === 'Outlet Manager' ? { locationId: me.locationId ?? NO_LOCATION } : {};

const docBody = z.strictObject({
  type: z.enum(['OPENING', 'RECEIPT', 'DAMAGE', 'EXPIRY', 'COUNT']),
  locationId: z.uuid(),
  productId: z.uuid(),
  bags: z.coerce.number().int().min(0).max(1_000_000),
  unitCost: z.coerce.number().min(0).max(1_000_000).multipleOf(0.01).optional(),
  docDate: isoDate,
  reference: z.string().trim().max(100).optional(),
  note: z.string().trim().max(500).optional(),
});
const ledgerQuery = z.object({ locationId: z.uuid().optional(), productId: z.uuid().optional() });

const kg = (bags: number, weightG: number) => (bags * weightG) / 1000;

@Controller('stock')
export class InventoryController {
  constructor(private readonly prisma: PrismaService, private readonly stock: StockService, private readonly books: JournalService) {}

  @Get('balances')
  @Require('inventory', 'view')
  async balances(@CurrentUser() me: Principal) {
    const rows = await this.prisma.stockBalance.findMany({
      where: { ...locationScope(me), location: { organizationId: me.organizationId } },
      include: { location: { select: { name: true } }, product: { select: { sku: true, name: true, weightPerBagG: true } } },
      orderBy: [{ locationId: 'asc' }, { product: { sku: 'asc' } }],
    });
    return rows.map((r) => ({
      id: `${r.locationId}:${r.productId}`, locationId: r.locationId, location: r.location.name, productId: r.productId,
      sku: r.product.sku, product: r.product.name, bags: r.bags, tonnes: kg(r.bags, r.product.weightPerBagG) / 1000,
    }));
  }

  @Get('ledger')
  @Require('inventory', 'view')
  async ledger(@Query(new ZodPipe(ledgerQuery)) q: z.infer<typeof ledgerQuery>, @CurrentUser() me: Principal) {
    const scope = locationScope(me);
    const rows = await this.prisma.stockMovement.findMany({
      where: { location: { organizationId: me.organizationId }, ...(q.productId ? { productId: q.productId } : {}), ...(scope.locationId ? scope : q.locationId ? { locationId: q.locationId } : {}) },
      include: { location: { select: { name: true } }, product: { select: { sku: true } } },
      orderBy: { id: 'desc' },
      take: 500,
    });
    return rows.map((r) => ({
      id: r.id.toString(), date: fmtDate(r.postingDate), location: r.location.name, sku: r.product.sku, type: r.type,
      bagsIn: r.bags > 0 ? r.bags : 0, bagsOut: r.bags < 0 ? -r.bags : 0, reference: `${r.refType} ${r.refId.slice(0, 8)}`, note: r.note,
    }));
  }

  @Get('documents')
  @Require('inventory', 'view')
  async documents(@CurrentUser() me: Principal) {
    const rows = await this.prisma.stockDocument.findMany({
      where: { ...locationScope(me), location: { organizationId: me.organizationId } },
      include: { location: { select: { name: true } }, product: { select: { sku: true } }, createdBy: { select: { employee: { select: { name: true } } } } },
      orderBy: { number: 'desc' },
      take: 500,
    });
    return rows.map((d) => ({
      id: d.id, number: `SD-${String(d.number).padStart(5, '0')}`, type: d.type, date: fmtDate(d.docDate), location: d.location.name,
      sku: d.product.sku, bags: d.bags, bookBags: d.bookBags, difference: d.bookBags === null ? null : d.bags - d.bookBags,
      unitCost: d.unitCost === null ? null : Number(d.unitCost), reference: d.reference, note: d.note, by: d.createdBy.employee.name,
    }));
  }

  @Post('documents')
  @Require('inventory', 'create')
  create(@Body(new ZodPipe(docBody)) b: z.infer<typeof docBody>, @CurrentUser() me: Principal, @Req() req: Request) {
    assertNotFuture(b.docDate);
    if (b.type === 'OPENING' && !me.isOwner && !me.permissions.includes('inventory.approve')) {
      throw new ForbiddenException('Opening stock needs approval rights');
    }
    if (me.role === 'Outlet Manager' && b.locationId !== me.locationId) throw new ForbiddenException('You can only change your own outlet');
    if (b.type !== 'COUNT' && b.bags < 1) throw new BadRequestException('bags: must be at least 1');
    if (['DAMAGE', 'EXPIRY', 'COUNT'].includes(b.type) && !b.note) throw new BadRequestException('note: please give a reason');

    return this.prisma.$transaction(async (tx) => {
      await tx.location.findFirstOrThrow({ where: { id: b.locationId, organizationId: me.organizationId, isActive: true } });
      await tx.product.findFirstOrThrow({ where: { id: b.productId, isActive: true } });
      let bookBags: number | null = null;
      if (b.type === 'COUNT') bookBags = await this.stock.lockedBalance(tx, b.locationId, b.productId);
      const { type, ...rest } = b;
      const doc = await tx.stockDocument.create({
        data: { ...rest, type, docDate: toDate(b.docDate), bookBags, createdById: me.userId },
        include: { location: { select: { name: true } }, product: { select: { sku: true } } },
      });
      const post = (bags: number, movement: Prisma.StockMovementCreateInput['type']) =>
        this.stock.post(tx, {
          locationId: b.locationId, productId: b.productId, bags, type: movement, postingDate: doc.docDate,
          refType: 'STOCK_DOC', refId: doc.id, userId: me.userId, unitCost: b.unitCost, note: b.note,
        });
      let change = 0;
      if (type === 'OPENING' || type === 'RECEIPT') change = b.bags;
      else if (type === 'DAMAGE' || type === 'EXPIRY') change = -b.bags;
      else change = b.bags - bookBags!;
      if (change !== 0) {
        await post(change, type === 'COUNT' ? 'COUNT_ADJUSTMENT' : type);
        // The value of the change is booked in the same transaction (skipped when no cost is known).
        await this.books.stockValue(tx, {
          productId: b.productId, bags: change, kind: type === 'RECEIPT' ? 'RECEIPT' : type === 'OPENING' ? 'OPENING' : type === 'COUNT' ? 'COUNT' : 'LOSS',
          date: doc.docDate, userId: me.userId, locationId: b.locationId, refType: 'STOCK_DOC', refId: doc.id,
          narration: `Stock ${type.toLowerCase()} SD-${String(doc.number).padStart(5, '0')}`, unitCost: b.unitCost ?? null,
        });
      }
      await audit(tx, { userId: me.userId, action: `STOCK_${type}`, entity: 'stock_document', entityId: doc.id, newValue: json({ ...doc, bookBags }), ip: req.ip });
      return { id: doc.id, number: doc.number, bookBags };
    });
  }
}
