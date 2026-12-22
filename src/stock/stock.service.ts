import { ConflictException, Injectable } from '@nestjs/common';
import { MovementType, Prisma } from '@prisma/client';

export type Posting = {
  locationId: string;
  productId: string;
  /** Signed whole bags: positive in, negative out. */
  bags: number;
  type: MovementType;
  postingDate: Date;
  refType: string;
  refId: string;
  userId: string;
  unitCost?: number | null;
  note?: string | null;
};

/** The only code allowed to change stock. Every change writes the ledger and the balance together. */
@Injectable()
export class StockService {
  async post(tx: Prisma.TransactionClient, p: Posting) {
    if (!Number.isInteger(p.bags) || p.bags === 0) throw new Error('Stock quantity must be a non-zero whole number of bags');
    try {
      // One atomic statement. Concurrent postings queue on the row, and the database
      // CHECK (bags >= 0) rejects any posting that would take the balance below zero.
      if (p.bags > 0) {
        await tx.$executeRaw`
          INSERT INTO stock_balances (location_id, product_id, bags)
          VALUES (${p.locationId}::uuid, ${p.productId}::uuid, ${p.bags})
          ON CONFLICT (location_id, product_id) DO UPDATE SET bags = stock_balances.bags + EXCLUDED.bags`;
      } else {
        // A removal cannot be an upsert: the proposed row would carry a negative quantity.
        const changed = await tx.$executeRaw`
          UPDATE stock_balances SET bags = bags + ${p.bags}
          WHERE location_id = ${p.locationId}::uuid AND product_id = ${p.productId}::uuid`;
        if (changed === 0) throw new ConflictException('Not enough stock available');
      }
    } catch (e) {
      if (e instanceof ConflictException) throw e;
      if (JSON.stringify(e, Object.getOwnPropertyNames(e as object)).includes('stock_balances_non_negative')) {
        throw new ConflictException('Not enough stock available');
      }
      throw e;
    }
    await tx.stockMovement.create({
      data: {
        locationId: p.locationId, productId: p.productId, bags: p.bags, type: p.type,
        postingDate: p.postingDate, unitCost: p.unitCost ?? null, refType: p.refType, refId: p.refId,
        note: p.note ?? null, createdById: p.userId,
      },
    });
  }

  /** Locks the balance row so the caller can read it and then post against it safely. */
  async lockedBalance(tx: Prisma.TransactionClient, locationId: string, productId: string) {
    const rows = await tx.$queryRaw<{ bags: number }[]>`
      SELECT bags FROM stock_balances WHERE location_id = ${locationId}::uuid AND product_id = ${productId}::uuid FOR UPDATE`;
    return rows[0]?.bags ?? 0;
  }
}
