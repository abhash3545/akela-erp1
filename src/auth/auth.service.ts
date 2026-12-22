import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { audit } from '../audit/audit';
import { PrismaService } from '../prisma/prisma.service';
import type { Principal } from './decorators';
import { hashPassword, verifyPassword } from './password';

export const SESSION_COOKIE = 'akela_session';
export const SESSION_MAX_MS = 24 * 60 * 60 * 1000;
const IDLE_MS = 8 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
const BAD_LOGIN = 'Wrong login or password, or account temporarily locked';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

@Injectable()
export class AuthService {
  // Verified when the login is unknown, so response time does not reveal which accounts exist.
  private readonly dummyHash = hashPassword(randomBytes(16).toString('hex'));

  constructor(private readonly prisma: PrismaService) {}

  async login(identifier: string, password: string, ip?: string) {
    const id = identifier.trim().toLowerCase();
    const digits = id.replace(/[\s-]/g, '').replace(/^\+91/, '');
    const mobile = /^\d{10}$/.test(digits) ? digits : '';
    const user = await this.prisma.user.findFirst({
      where: { employee: { OR: [{ email: id }, { mobile }] } },
      include: { employee: true },
    });
    const matches = await verifyPassword(user?.passwordHash ?? (await this.dummyHash), password);
    const locked = !!user?.lockedUntil && user.lockedUntil > new Date();

    if (!user || !matches || locked || !user.isActive || user.employee.status === 'LEFT') {
      if (user && !matches && !locked) {
        const { failedAttempts } = await this.prisma.user.update({
          where: { id: user.id },
          data: { failedAttempts: { increment: 1 } },
        });
        if (failedAttempts >= MAX_FAILURES) {
          await this.prisma.user.update({
            where: { id: user.id },
            data: { failedAttempts: 0, lockedUntil: new Date(Date.now() + LOCK_MS) },
          });
        }
      }
      await audit(this.prisma, { userId: user?.id, action: 'LOGIN_FAILED', entity: 'user', entityId: user?.id, ip });
      throw new UnauthorizedException(BAD_LOGIN);
    }

    const token = randomBytes(32).toString('base64url');
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { failedAttempts: 0, lockedUntil: null } });
      await tx.session.create({
        data: { tokenHash: sha256(token), userId: user.id, expiresAt: new Date(Date.now() + SESSION_MAX_MS) },
      });
      await audit(tx, { userId: user.id, action: 'LOGIN', entity: 'user', entityId: user.id, ip });
    });
    return token;
  }

  async resolve(token: string): Promise<Principal | null> {
    const tokenHash = sha256(token);
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      include: { user: { include: { employee: true, role: { include: { permissions: true } } } } },
    });
    if (!session) return null;
    const { user } = session;
    const now = Date.now();
    if (
      session.expiresAt.getTime() <= now ||
      now - session.lastSeenAt.getTime() > IDLE_MS ||
      !user.isActive ||
      user.employee.status === 'LEFT'
    ) {
      await this.prisma.session.deleteMany({ where: { tokenHash } });
      return null;
    }
    if (now - session.lastSeenAt.getTime() > 60_000) {
      await this.prisma.session.updateMany({ where: { tokenHash }, data: { lastSeenAt: new Date() } });
    }
    return {
      userId: user.id,
      organizationId: user.employee.organizationId,
      employeeId: user.employee.id,
      locationId: user.employee.locationId,
      name: user.employee.name,
      role: user.role.name,
      isOwner: user.role.isSuperAdmin,
      mustChangePassword: user.mustChangePassword,
      permissions: user.role.permissions.map((p) => `${p.module}.${p.action}`),
      tokenHash,
    };
  }

  async logout(p: Principal, ip?: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.session.deleteMany({ where: { tokenHash: p.tokenHash } });
      await audit(tx, { userId: p.userId, action: 'LOGOUT', entity: 'user', entityId: p.userId, ip });
    });
  }

  async changePassword(p: Principal, current: string, next: string, ip?: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: p.userId } });
    if (!(await verifyPassword(user.passwordHash, current))) {
      throw new BadRequestException('Current password is wrong');
    }
    if (current === next) throw new BadRequestException('Choose a different password');
    const passwordHash = await hashPassword(next);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: p.userId }, data: { passwordHash, mustChangePassword: false } });
      await tx.session.deleteMany({ where: { userId: p.userId, tokenHash: { not: p.tokenHash } } });
      await audit(tx, { userId: p.userId, action: 'PASSWORD_CHANGED', entity: 'user', entityId: p.userId, ip });
    });
  }
}
