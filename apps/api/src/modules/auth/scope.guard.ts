import { CanActivate, createParamDecorator, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { OrganizationRole, VendorRole } from '@prisma/client';
import { ORG_ROLES_KEY, VENDOR_ROLES_KEY } from '../../common/decorators/auth.decorators';
import { DomainException } from '../../common/domain.exception';
import type { RequestWithContext } from '../../common/types/auth.types';
import { TenantScopeService } from './tenant-scope.service';

type Scope = 'organization' | 'event' | 'vendor' | 'booking' | 'organiserBooking' | 'order';
const scopeKey = Symbol('scope');
export const RequireScope = (scope: Scope) => SetMetadata(scopeKey, scope);
export const AuthorizedResource = createParamDecorator((_, ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest().authorizedResource,
);
export type Resource<K extends keyof TenantScopeService> = Awaited<ReturnType<TenantScopeService[K]>>;

@Injectable()
export class ScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly tenant: TenantScopeService) {}

  async canActivate(ctx: ExecutionContext) {
    if (ctx.getType() !== 'http') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    const scope = this.reflector.getAllAndOverride<Scope>(scopeKey, targets);
    const org = this.reflector.getAllAndOverride<OrganizationRole[]>(ORG_ROLES_KEY, targets);
    const vendor = this.reflector.getAllAndOverride<VendorRole[]>(VENDOR_ROLES_KEY, targets);
    if (!scope) return !org && !vendor;
    if (org && scope !== 'organization' && scope !== 'event' && scope !== 'organiserBooking') return false;
    if (vendor && scope !== 'vendor' && scope !== 'booking') return false;

    const req = ctx.switchToHttp().getRequest<RequestWithContext & { authorizedResource?: unknown }>();
    const user = req.user;
    if (!user) throw DomainException.unauthenticated();
    const param = scope === 'order' ? 'orderIdOrCode' : scope + 'Id';
    let id: unknown = req.params[param];
    if (scope === 'order') id = req.params.orderIdOrCode ?? req.params.orderId ?? req.params.orderCode;
    if (scope === 'organiserBooking') id = req.params.bookingId;
    if (scope === 'organization' && !id) id = req.method === 'GET' ? req.query.organizationId : req.body?.organizationId;
    if (scope === 'vendor' && !id) {
      id = req.query.vendorId ?? (user.vendors.length === 1 ? user.vendors[0]?.vendorId : undefined);
    }
    if (typeof id !== 'string' || !id) throw DomainException.notFound('Resource not found.');
    const resolve = {
      organization: () => this.tenant.assertOrgAccess(user, id, org),
      event: () => this.tenant.assertEventOrgAccess(user, id, org),
      vendor: () => this.tenant.assertVendorAccess(user, id, vendor),
      organiserBooking: () => this.tenant.assertBookingOrgAccess(user, id, org),
      booking: () => this.tenant.assertBookingVendorAccess(user, id, vendor),
      order: () => this.tenant.assertOrderAccess(user, id, req.query.eventId),
    };
    req.authorizedResource = await resolve[scope]();
    return true;
  }
}
