import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { OrganizationRole, VendorRole } from '@prisma/client';
import type { AuthenticatedUser, RequestWithContext } from '../types/auth.types';

export const IS_PUBLIC_KEY = 'isPublic';
export const ORG_ROLES_KEY = 'orgRoles';
export const VENDOR_ROLES_KEY = 'vendorRoles';

/** Marks a route as publicly accessible (bypasses global JwtAuthGuard). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Requires the caller to hold one of these roles in the target organization. */
export const RequireOrgRoles = (...roles: OrganizationRole[]) =>
  SetMetadata(ORG_ROLES_KEY, roles);

/** Requires the caller to hold one of these roles in the target vendor. */
export const RequireVendorRoles = (...roles: VendorRole[]) =>
  SetMetadata(VENDOR_ROLES_KEY, roles);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const req = ctx.switchToHttp().getRequest<RequestWithContext>();
    return req.user as AuthenticatedUser;
  },
);
