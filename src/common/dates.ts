import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

/** Calendar date as YYYY-MM-DD, validated. Returned to clients in the same form. */
export const isoDate = z.iso.date();
export const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const fmtDate = (d: Date) => d.toISOString().slice(0, 10);
/** The Indian business date right now. */
export const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export function assertNotFuture(date: string) {
  if (date > today()) throw new BadRequestException('Date cannot be in the future');
}
