import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { Action, ModuleName } from './permissions';

export type Principal = {
  userId: string;
  organizationId: string;
  employeeId: string;
  locationId: string | null;
  name: string;
  role: string;
  isOwner: boolean;
  mustChangePassword: boolean;
  permissions: string[];
  tokenHash: string;
};
export type AuthedRequest = Request & { principal?: Principal };

export const Public = () => SetMetadata('public', true);
export const OwnerOnly = () => SetMetadata('ownerOnly', true);
export const Require = (module: ModuleName, action: Action) =>
  SetMetadata('permission', `${module}.${action}`);
/** Allowed even while a temporary password still has to be changed. */
export const AllowTemporaryPassword = () => SetMetadata('allowTemporary', true);

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>().principal,
);
