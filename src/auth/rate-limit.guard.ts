import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import type { Request } from 'express';

const WINDOW_MS = 15 * 60 * 1000;
const LIMIT = 30;

/** Per-address login limit, held in memory: valid for a single server instance. */
@Injectable()
export class LoginRateLimit implements CanActivate {
  private readonly hits = new Map<string, { count: number; reset: number }>();

  canActivate(ctx: ExecutionContext) {
    const ip = ctx.switchToHttp().getRequest<Request>().ip ?? 'unknown';
    const now = Date.now();
    if (this.hits.size > 10_000) this.hits.clear();
    let entry = this.hits.get(ip);
    if (!entry || entry.reset < now) this.hits.set(ip, (entry = { count: 0, reset: now + WINDOW_MS }));
    if (++entry.count > LIMIT) throw new HttpException('Too many attempts. Try again later.', 429);
    return true;
  }
}
