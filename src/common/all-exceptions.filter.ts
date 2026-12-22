import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

/** One error shape for every endpoint; internal details are logged, never returned. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const { status, message } = this.describe(exception);
    if (status >= 500) {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }
    host.switchToHttp().getResponse<Response>().status(status).json({ statusCode: status, message });
  }

  private describe(e: unknown): { status: number; message: string } {
    if (e instanceof HttpException) {
      return { status: e.getStatus(), message: e.message };
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === 'P2002') return { status: 409, message: 'Record already exists' };
      if (e.code === 'P2025') return { status: 404, message: 'Record not found' };
      if (e.code === 'P2003') return { status: 409, message: 'Related record constraint failed' };
    }
    // body-parser errors (malformed JSON, payload too large) carry a 4xx status
    const status = (e as { status?: unknown } | null)?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return { status, message: 'Invalid request' };
    }
    return { status: 500, message: 'Internal server error' };
  }
}
