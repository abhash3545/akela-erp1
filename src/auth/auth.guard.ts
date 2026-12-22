import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService, SESSION_COOKIE } from './auth.service';
import type { AuthedRequest } from './decorators';

/** Applied globally: every route needs a session unless marked @Public. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: AuthService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const meta = <T>(key: string) => this.reflector.getAllAndOverride<T>(key, [ctx.getHandler(), ctx.getClass()]);

    // CSRF: other sites cannot send a custom header, because CORS is not enabled.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-requested-with'] !== 'akela') {
      throw new ForbiddenException('Missing request header');
    }
    if (meta<boolean>('public')) return true;

    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    const principal = token ? await this.auth.resolve(token) : null;
    if (!principal) throw new UnauthorizedException('Please sign in');
    req.principal = principal;

    if (principal.mustChangePassword && !meta<boolean>('allowTemporary')) {
      throw new ForbiddenException('Change your temporary password first');
    }
    if (meta<boolean>('ownerOnly') && !principal.isOwner) throw new ForbiddenException('Owner only');
    const needed = meta<string>('permission');
    if (needed && !principal.isOwner && !principal.permissions.includes(needed)) {
      throw new ForbiddenException('You do not have permission for this');
    }
    return true;
  }
}

function readCookie(header: string | undefined, name: string) {
  return header?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
}
