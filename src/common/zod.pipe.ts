import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { z } from 'zod';

export class ZodPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const problems = result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
      throw new BadRequestException(problems.join('; '));
    }
    return result.data;
  }
}
