import {
  applyDecorators, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { toDataURL } from 'qrcode';
import { CurrentUser, Public, RequireOrgRoles, RequireVendorRoles } from '../../common/decorators/auth.decorators';
import type { AuthenticatedUser } from '../../common/types/auth.types';
import { getEnv } from '../../config/env';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AuthorizedResource, RequireScope, type Resource } from '../auth/scope.guard';
import { MarketplaceService } from './marketplace.service';
import {
  Catalog, Confirm, CreateEvent, Discovery, EditEvent, EditItem, EditProfile, Invite, Page, Respond, VendorPage, Windows,
} from './marketplace.dto';

const page = ({ limit, offset }: Page) => ({ take: limit, skip: offset });
const manage = (scope: 'event' | 'organization' | 'organiserBooking') =>
  applyDecorators(RequireScope(scope), RequireOrgRoles('OWNER', 'ORGANISER'));
const vendorScope = () => applyDecorators(RequireScope('vendor'),
  ApiQuery({ name: 'vendorId', required: false, type: String, description: 'Required for multiple memberships' }));
type Membership = Resource<'assertVendorAccess'>;
const vendorSummary = {
  id: true, displayName: true, slug: true, cuisines: true, description: true, ratingAvg: true,
  ratingCount: true, isPureVeg: true, capacityPerHour: true, avgPrepMin: true,
  avgPriceMinPaise: true, avgPriceMaxPaise: true, fssaiVerified: true, isDemo: true,
};
const eventSummary = {
  id: true, slug: true, name: true, venueName: true, pickupZone: true, startDate: true, endDate: true,
  dailyOpenTime: true, dailyCloseTime: true, timezone: true, slotIntervalMinutes: true,
  attendeePlatformFeePaise: true, status: true, isDemo: true,
};

@ApiTags('organiser')
@ApiBearerAuth()
@Controller('organiser')
export class OrganiserController {
  constructor(private readonly db: PrismaService, private readonly market: MarketplaceService) {}

  @Get('events')
  @RequireScope('organization')
  organiserEvents(@Query('organizationId', ParseUUIDPipe) organizationId: string) {
    return this.db.event.findMany({
      where: { organizationId, status: { not: 'ARCHIVED' } },
      select: eventSummary, orderBy: { startDate: 'desc' },
    });
  }

  @Post('events')
  @manage('organization')
  createEvent(@Body() input: CreateEvent, @AuthorizedResource() member: Resource<'assertOrgAccess'>) {
    return this.market.create({ ...input, organizationId: member.organizationId }, member.organization.isDemo);
  }

  @Get('events/:eventId')
  @RequireScope('event')
  getEvent(@Param('eventId') id: string) {
    return this.db.event.findUniqueOrThrow({ where: { id } });
  }

  @Patch('events/:eventId')
  @manage('event')
  editEvent(@Param('eventId') id: string, @Body() input: EditEvent) {
    return this.market.edit(id, input);
  }

  @Delete('events/:eventId')
  @manage('event')
  archiveEvent(@Param('eventId') id: string) {
    return this.market.archive(id);
  }

  @Post('events/:eventId/publish')
  @HttpCode(200)
  @manage('event')
  publishEvent(@Param('eventId') id: string) {
    return this.market.publish(id);
  }

  @Get('events/:eventId/qr')
  @RequireScope('event')
  async eventQr(@Param('eventId') id: string) {
    const { slug } = await this.db.event.findUniqueOrThrow({ where: { id } });
    const env = getEnv();
    const url = new URL('/events/' + encodeURIComponent(slug), env.WEB_ORIGIN ?? env.CORS_ORIGIN.split(',')[0]).href;
    return { slug, url, qrDataUrl: await toDataURL(url) };
  }

  @Get('events/:eventId/vendor-discovery')
  @RequireScope('event')
  discover(@Param('eventId') eventId: string, @Query() query: Discovery) {
    return this.db.vendor.findMany({
      ...page(query), orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      where: {
        capacityPerHour: { gte: query.minCapacity }, isPureVeg: query.vegOnly === 'true' || undefined,
        OR: query.q ? [
          { displayName: { contains: query.q, mode: 'insensitive' } }, { cuisines: { has: query.q } },
        ] : undefined,
      },
      select: { ...vendorSummary, bookings: { where: { eventId } } },
    });
  }

  @Post('events/:eventId/bookings')
  @manage('event')
  requestBooking(@Param('eventId') id: string, @Body() input: Invite, @CurrentUser() user: AuthenticatedUser) {
    return this.market.invite(id, input, user.id);
  }

  @Post('bookings/:bookingId/confirm')
  @HttpCode(200)
  @manage('organiserBooking')
  confirmBooking(@Param('bookingId') id: string, @Body() input: Confirm) {
    return this.market.transition(id, input);
  }

  @Post('bookings/:bookingId/cancel')
  @HttpCode(200)
  @manage('organiserBooking')
  cancelBooking(@Param('bookingId') id: string) {
    return this.market.transition(id, 'withdraw');
  }
}

@ApiTags('vendor')
@ApiBearerAuth()
@Controller('vendor')
export class VendorController {
  constructor(private readonly db: PrismaService, private readonly market: MarketplaceService) {}

  @Get('profile')
  @vendorScope()
  vendorProfile(@AuthorizedResource() member: Membership) {
    return member.vendor;
  }

  @Patch('profile')
  @vendorScope()
  @RequireVendorRoles('OWNER','MANAGER')
  editProfile(@AuthorizedResource() member: Membership, @Body() input: EditProfile) {
    return this.market.profile(member.vendorId, input);
  }

  private list(vendorId: string, query: Page, requested = false) {
    return this.db.vendorBooking.findMany({
      ...page(query), where: { vendorId, status: requested ? 'REQUESTED' : undefined },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: { event: { select: { ...eventSummary, requirementsText: true, expectedDailyAttendance: true, vendorCommissionBps: true } } },
    });
  }

  @Get('bookings')
  @vendorScope()
  vendorBookings(@AuthorizedResource() member: Membership, @Query() query: VendorPage) {
    return this.list(member.vendorId, query);
  }

  @Get('booking-requests')
  @vendorScope()
  bookingRequests(@AuthorizedResource() member: Membership, @Query() query: VendorPage) {
    return this.list(member.vendorId, query, true);
  }

  @Post('bookings/:bookingId/respond')
  @HttpCode(200)
  @RequireScope('booking')
  @RequireVendorRoles('OWNER','MANAGER')
  respondBooking(@Param('bookingId') id: string, @Body() input: Respond) {
    return this.market.transition(id, input);
  }

  @Get('bookings/:bookingId/menu-stock')
  @RequireScope('booking')
  menuStock(@Param('bookingId') vendorBookingId: string, @Query() query: Page) {
    return this.db.eventMenuItem.findMany({
      ...page(query), where: { vendorBookingId }, orderBy: { id: 'asc' }, include: { menuItem: true },
    });
  }

  @Patch('bookings/:bookingId/menu-items/:eventMenuItemId')
  @RequireScope('booking')
  editItem(@Param('bookingId') bookingId: string, @Param('eventMenuItemId', ParseUUIDPipe) id: string,
    @Body() input: EditItem) {
    return this.market.updateItem(bookingId, id, input);
  }
}

const visible: Prisma.EventWhereInput = { status: { in: ['PUBLISHED','LIVE'] } };
const stallSummary = {
  id: true, eventId: true, stallCode: true, collectionPoint: true, vendor: { select: vendorSummary },
};
const dish = {
  id: true, name: true, category: true, description: true, isVeg: true, isBestseller: true, imageUrl: true,
};

@ApiTags('marketplace')
@Public()
@Controller('events')
export class PublicEventsController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  directory(@Query() query: Page) {
    return this.db.event.findMany({
      ...page(query), where: visible, orderBy: [{ startDate: 'asc' }, { id: 'asc' }], select: eventSummary,
    });
  }

  @Get(':slug/public')
  publicEvent(@Param('slug') slug: string) {
    return this.db.event.findFirstOrThrow({
      where: { slug, ...visible },
      select: { ...eventSummary, bookings: { where: { status: 'CONFIRMED' }, select: stallSummary } },
    });
  }

  @Get(':slug/catalog')
  async catalog(@Param('slug') slug: string, @Query() query: Catalog) {
    const event = await this.db.event.findFirstOrThrow({ where: { slug, ...visible }, select: { id: true } });
    return this.db.eventMenuItem.findMany({
      ...page(query), orderBy: { id: 'asc' },
      where: {
        vendorBooking: { eventId: event.id, event: visible, status: 'CONFIRMED', vendor: { avgPrepMin: { lte: query.maxPrepMin } } },
        menuItem: { category: query.category, isVeg: query.vegOnly === 'true' || undefined },
        OR: query.q ? [
          { menuItem: { name: { contains: query.q, mode: 'insensitive' } } },
          { vendorBooking: { vendor: { displayName: { contains: query.q, mode: 'insensitive' } } } },
        ] : undefined,
      },
      include: { menuItem: { select: dish }, vendorBooking: { select: stallSummary } },
    });
  }

  @Get(':slug/stalls/:bookingId/menu')
  stallMenu(@Param('slug') slug: string, @Param('bookingId', ParseUUIDPipe) id: string, @Query() query: Page) {
    return this.db.vendorBooking.findFirstOrThrow({
      where: { id, event: { slug, ...visible }, status: 'CONFIRMED' },
      select: { ...stallSummary, eventMenuItems: {
        ...page(query), orderBy: { id: 'asc' }, include: { menuItem: { select: dish } },
      } },
    });
  }

  @Get(':slug/stalls/:bookingId/pickup-windows')
  async pickupWindows(@Param('slug') slug: string, @Param('bookingId', ParseUUIDPipe) id: string, @Query() query: Windows) {
    const stall = await this.db.vendorBooking.findFirstOrThrow({
      where: { id, event: { slug, ...visible }, status: 'CONFIRMED' },
      select: { pickupWindows: {
        ...page(query), orderBy: { startsAt: 'asc' },
        where: { serviceDate: query.date ? new Date(query.date) : undefined, startsAt: { gt: new Date() } },
      } },
    });
    return stall.pickupWindows;
  }
}
