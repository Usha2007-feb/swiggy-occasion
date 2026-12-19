import { Injectable } from '@nestjs/common';
import { EventStatus, BookingStatus, OrganizationRole, VendorRole } from '@prisma/client';
import { DomainException } from '../../common/domain.exception';
import type { AuthenticatedUser } from '../../common/types/auth.types';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * Centralized DB-backed RBAC and cross-tenant isolation resolver (PLAN.md §9).
 *
 * Security invariants:
 * - Never trusts organizationId, eventId, or vendorId from request body for authz.
 * - Cross-tenant resource requests return 404 (prevents leaking existence).
 * - Insufficient role *within* a tenant the caller belongs to returns 403.
 */
@Injectable()
export class TenantScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async assertOrgAccess(
    user: AuthenticatedUser,
    organizationId: string,
    allowedRoles?: readonly OrganizationRole[],
  ) {
    if (!isValidUuid(organizationId)) {
      throw DomainException.notFound('Organization not found.');
    }

    const membership = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId: user.id } },
      include: { organization: true },
    });

    if (!membership) {
      throw DomainException.notFound('Organization not found.');
    }

    if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(membership.role)) {
      throw DomainException.forbidden('Insufficient organization role for this action.');
    }

    return membership;
  }

  async assertEventOrgAccess(
    user: AuthenticatedUser,
    eventId: string,
    allowedRoles?: readonly OrganizationRole[],
  ) {
    if (!isValidUuid(eventId)) {
      throw DomainException.notFound('Event not found.');
    }

    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: {
        organization: {
          include: {
            members: {
              where: { userId: user.id },
              select: { role: true },
            },
          },
        },
      },
    });

    const membership = event?.organization.members[0];
    if (!event || !membership) {
      throw DomainException.notFound('Event not found.');
    }

    if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(membership.role)) {
      throw DomainException.forbidden('Insufficient organization role for this event.');
    }

    return { event, role: membership.role };
  }

  async assertVendorAccess(
    user: AuthenticatedUser,
    vendorId: string,
    allowedRoles?: readonly VendorRole[],
  ) {
    if (!isValidUuid(vendorId)) {
      throw DomainException.notFound('Vendor not found.');
    }

    const membership = await this.prisma.vendorMember.findUnique({
      where: { vendorId_userId: { vendorId, userId: user.id } },
      include: { vendor: true },
    });

    if (!membership) {
      throw DomainException.notFound('Vendor not found.');
    }

    if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(membership.role)) {
      throw DomainException.forbidden('Insufficient vendor role for this action.');
    }

    return membership;
  }

  async assertBookingOrgAccess(user: AuthenticatedUser, id: string, roles?: readonly OrganizationRole[]) {
    if (!isValidUuid(id)) throw DomainException.notFound();
    const booking = await this.prisma.vendorBooking.findUnique({ where: { id } });
    if (!booking) throw DomainException.notFound();
    await this.assertEventOrgAccess(user, booking.eventId, roles);
    return booking;
  }

  async assertBookingVendorAccess(
    user: AuthenticatedUser,
    bookingId: string,
    allowedRoles?: readonly VendorRole[],
  ) {
    if (!isValidUuid(bookingId)) {
      throw DomainException.notFound('Booking not found.');
    }

    const booking = await this.prisma.vendorBooking.findUnique({
      where: { id: bookingId },
      include: {
        vendor: {
          include: {
            members: {
              where: { userId: user.id },
              select: { role: true },
            },
          },
        },
        event: {
          select: { id: true, slug: true, name: true, organizationId: true, status: true },
        },
      },
    });

    const membership = booking?.vendor.members[0];
    if (!booking || !membership) {
      throw DomainException.notFound('Booking not found.');
    }

    if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(membership.role)) {
      throw DomainException.forbidden('Insufficient vendor role for this booking.');
    }

    return { booking, role: membership.role };
  }

  async assertOrderAccess(user: AuthenticatedUser, orderIdOrCode: string, eventId?: unknown) {
    if (eventId !== undefined && (typeof eventId !== 'string' || !isValidUuid(eventId))) throw DomainException.notFound();
    const where = isValidUuid(orderIdOrCode)
      ? { id: orderIdOrCode }
      : { orderCode: orderIdOrCode.toUpperCase() };

    const matches = await this.prisma.order.findMany({
      take: 2,
      where: {
        ...where, eventId,
        OR: [
          { attendeeUserId: user.id },
          { vendorBooking: { vendor: { members: { some: { userId: user.id } } } } },
          { event: { organization: { members: { some: { userId: user.id } } } } },
        ],
      },
      include: {
        event: {
          include: {
            organization: {
              include: {
                members: { where: { userId: user.id }, select: { role: true } },
              },
            },
          },
        },
        vendorBooking: {
          include: {
            vendor: {
              include: {
                members: { where: { userId: user.id }, select: { role: true } },
              },
            },
          },
        },
      },
    });

    if (matches.length > 1) throw new DomainException({
      status: 409, code: 'AMBIGUOUS_ORDER_CODE', title: 'Event required', detail: 'Specify eventId or use the order ID.',
    });
    const [order] = matches;
    if (!order) {
      throw DomainException.notFound('Order not found.');
    }

    const isAttendeeOwner = order.attendeeUserId === user.id;
    const isVendorMember = order.vendorBooking.vendor.members.length > 0;
    const isOrgMember = order.event.organization.members.length > 0;

    if (!isAttendeeOwner && !isVendorMember && !isOrgMember) {
      throw DomainException.notFound('Order not found.');
    }

    return {
      order,
      accessAs: isAttendeeOwner ? 'ATTENDEE' : isVendorMember ? 'VENDOR' : 'ORGANISER',
    } as const;
  }

  /**
   * Authorizes Socket.IO room subscriptions strictly from DB state (PLAN.md §8.3).
   */
  async canJoinRoom(user: AuthenticatedUser, room: string): Promise<boolean> {
    if (typeof room !== 'string' || room.length > 120) return false;

    const eventPublic = /^event:([0-9a-f-]+):public$/i.exec(room);
    if (eventPublic?.[1]) {
      const eventId = eventPublic[1];
      if (!isValidUuid(eventId)) return false;
      const event = await this.prisma.event.findUnique({
        where: { id: eventId },
        select: {
          status: true,
          organization: { select: { members: { where: { userId: user.id }, select: { userId: true } } } },
          bookings: {
            select: {
              vendor: { select: { members: { where: { userId: user.id }, select: { userId: true } } } },
            },
          },
        },
      });
      if (!event) return false;
      if (event.status === EventStatus.PUBLISHED || event.status === EventStatus.LIVE) return true;
      if (event.organization.members.length > 0) return true;
      return event.bookings.some((b) => b.vendor.members.length > 0);
    }

    const stallRoom = /^stall:([0-9a-f-]+)$/i.exec(room);
    if (stallRoom?.[1]) {
      const bookingId = stallRoom[1];
      if (!isValidUuid(bookingId)) return false;
      const booking = await this.prisma.vendorBooking.findUnique({
        where: { id: bookingId },
        select: {
          status: true,
          event: {
            select: {
              status: true,
              organization: { select: { members: { where: { userId: user.id }, select: { userId: true } } } },
            },
          },
          vendor: { select: { members: { where: { userId: user.id }, select: { userId: true } } } },
        },
      });
      if (!booking) return false;
      const isPubliclyVisible =
        booking.status === BookingStatus.CONFIRMED &&
        (booking.event.status === EventStatus.PUBLISHED || booking.event.status === EventStatus.LIVE);
      return (
        isPubliclyVisible ||
        booking.vendor.members.length > 0 ||
        booking.event.organization.members.length > 0
      );
    }

    const eventOrg = /^event:([0-9a-f-]+):organiser$/i.exec(room);
    if (eventOrg?.[1]) {
      try {
        await this.assertEventOrgAccess(user, eventOrg[1]);
        return true;
      } catch {
        return false;
      }
    }

    const vendorOps = /^vendor:([0-9a-f-]+):ops$/i.exec(room);
    if (vendorOps?.[1]) {
      try {
        await this.assertVendorAccess(user, vendorOps[1]);
        return true;
      } catch {
        return false;
      }
    }

    const orderRoom = /^order:([0-9a-f-]+)$/i.exec(room);
    if (orderRoom?.[1]) {
      if (!isValidUuid(orderRoom[1])) return false;
      try {
        await this.assertOrderAccess(user, orderRoom[1]);
        return true;
      } catch {
        return false;
      }
    }

    return false;
  }
}
