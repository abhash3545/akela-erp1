import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** Plain JSON copy (dates and decimals become strings) for audit rows. */
export const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export function assertGstinMatchesState(gstin: string | null | undefined, stateCode: string) {
  if (gstin && !gstin.startsWith(stateCode)) {
    throw new BadRequestException('gstin: does not match the state code');
  }
}
