import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { OrganizationRole, VendorRole } from '@prisma/client';
import { RequireOrgRoles, RequireVendorRoles } from '../../common/decorators/auth.decorators';
import { AuthorizedResource, RequireScope, type Resource } from './scope.guard';

/**
 * Minimal read-only tenant-scope endpoints verifying org, event, vendor,
 * booking, and order isolation prior to Phase 2/3 domain CRUD modules.
 * Cross-tenant access always returns 404 (PLAN.md §9).
 */
@ApiTags('access-context')
@ApiBearerAuth()
@Controller('context')
export class ScopeContextController {
  @Get('organizations/:organizationId')
  @ApiOperation({ summary: 'Verify caller membership within an organization' })
  @ApiParam({ name: 'organizationId', type: String })
  @RequireScope('organization')
  orgContext(@AuthorizedResource() membership: Resource<'assertOrgAccess'>) {
    return {
      organizationId: membership.organizationId,
      slug: membership.organization.slug,
      name: membership.organization.name,
      role: membership.role,
    };
  }

  @Get('events/:eventId')
  @ApiOperation({ summary: 'Verify organiser membership for a specific event' })
  @ApiParam({ name: 'eventId', type: String })
  @RequireScope('event')
  eventContext(@AuthorizedResource() { event, role }: Resource<'assertEventOrgAccess'>) {
    return {
      eventId: event.id,
      organizationId: event.organizationId,
      slug: event.slug,
      name: event.name,
      status: event.status,
      role,
    };
  }

  @Get('events/:eventId/manage')
  @ApiOperation({ summary: 'Verify OWNER/ORGANISER write-level role for an event' })
  @ApiParam({ name: 'eventId', type: String })
  @RequireScope('event')
  @RequireOrgRoles(OrganizationRole.OWNER, OrganizationRole.ORGANISER)
  eventManageContext(@AuthorizedResource() { event, role }: Resource<'assertEventOrgAccess'>) {
    return {
      eventId: event.id,
      organizationId: event.organizationId,
      role,
      canManage: true,
    };
  }

  @Get('vendors/:vendorId')
  @ApiOperation({ summary: 'Verify caller membership within a vendor' })
  @ApiParam({ name: 'vendorId', type: String })
  @RequireScope('vendor')
  vendorContext(@AuthorizedResource() membership: Resource<'assertVendorAccess'>) {
    return {
      vendorId: membership.vendorId,
      slug: membership.vendor.slug,
      displayName: membership.vendor.displayName,
      role: membership.role,
    };
  }

  @Get('bookings/:bookingId')
  @ApiOperation({ summary: 'Verify vendor membership for a specific event booking' })
  @ApiParam({ name: 'bookingId', type: String })
  @RequireScope('booking')
  @RequireVendorRoles(VendorRole.OWNER, VendorRole.MANAGER, VendorRole.STAFF)
  bookingContext(@AuthorizedResource() { booking, role }: Resource<'assertBookingVendorAccess'>) {
    return {
      bookingId: booking.id,
      eventId: booking.eventId,
      vendorId: booking.vendorId,
      status: booking.status,
      stallCode: booking.stallCode,
      role,
    };
  }

  @Get('orders/:orderIdOrCode')
  @ApiOperation({ summary: 'Verify attendee/vendor/organiser access to an order' })
  @ApiParam({ name: 'orderIdOrCode', type: String })
  @RequireScope('order')
  orderContext(@AuthorizedResource() { order, accessAs }: Resource<'assertOrderAccess'>) {
    return {
      orderId: order.id,
      orderCode: order.orderCode,
      eventId: order.eventId,
      vendorBookingId: order.vendorBookingId,
      status: order.status,
      accessAs,
    };
  }
}
