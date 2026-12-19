import {
  Body, Controller, Get, Req, HttpCode, Param, ParseUUIDPipe, Post, Query, Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { OrderStatus, Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/auth.decorators';
import { DomainException } from '../../common/domain.exception';
import type { AuthenticatedUser } from '../../common/types/auth.types';
import { getEnv } from '../../config/env';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AuthorizedResource, RequireScope, type Resource } from '../auth/scope.guard';
import { Page } from '../marketplace/marketplace.dto';
import { Checkout, problem } from './cart';
import { CheckoutService, SimulatedUpi } from './checkout.service';
import { FulfilmentService } from './fulfilment.service';
import { Advance, Cancel, Mine, Override, Queue, Receipt, Transition } from './orders.dto';

type Access = Resource<'assertOrderAccess'>;
const page = ({ offset, limit }: Page) => ({ skip: offset, take: limit });
const active: OrderStatus[] = ['PLACED','ACCEPTED','PREPARING'];
const summary = {
  id: true, orderCode: true, eventId: true, vendorBookingId: true, pickupWindowId: true, isDemo: true,
  status: true, paymentStatus: true, version: true, totalPaise: true, subtotalPaise: true, attendeeFeePaise: true,
  stallCodeSnapshot: true, placedAt: true, acceptedAt: true, preparingAt: true, readyAt: true, completedAt: true,
  cancelledAt: true, items: true, pickupWindow: { select: { startsAt: true, endsAt: true } },
  event: { select: { slug: true, timezone: true } },
  vendorBooking: { select: { collectionPoint: true, vendor: { select: { displayName: true } } } },
};
const paid: Prisma.OrderWhereInput = {
  paymentStatus: 'SIMULATED_PAID', status: { notIn: ['CANCELLED','EXPIRED'] },
  payments: { some: { status: 'SUCCEEDED' } },
};
const pinLimit = () => Throttle({ default: { limit: 20, ttl: 60000 } });
const eventSelector = () => ApiQuery({ name: 'eventId', required: false, type: String });

@ApiBearerAuth()
@ApiTags('orders')
@Controller()
export class OrdersController {
  constructor(private readonly db: PrismaService, private readonly checkout: CheckoutService,
    private readonly payment: SimulatedUpi, private readonly fulfilment: FulfilmentService) {}

  @Post('orders')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiHeader({ name: 'Idempotency-Key', required: true, schema: { type: 'string', format: 'uuid' } })
  async createOrder(@Body() cart: Checkout, @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const key = request.header('Idempotency-Key') ?? '';
    if (!/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(key)) {
      throw problem('VALIDATION_ERROR', 'A UUIDv4 Idempotency-Key is required.', 400);
    }
    const result = await this.checkout.create(user, key.toLowerCase(), cart);
    if (result.replayed) response.setHeader('Idempotency-Replayed', 'true');
    return result.body;
  }

  // Checkout already settled the simulated payment. Subsequent calls only return its receipt.
  @Post('payments/simulate')
  @HttpCode(200)
  simulatedPayment(@Body() input: Receipt, @CurrentUser() user: AuthenticatedUser) {
    this.payment.assertEnabled();
    return this.db.payment.findFirstOrThrow({
      where: { orderId: input.orderId, order: { attendeeUserId: user.id }, isSimulated: true },
      select: { orderId: true, provider: true, status: true, amountPaise: true, isSimulated: true },
    });
  }

  @Get('orders/mine')
  myOrders(@CurrentUser() user: AuthenticatedUser, @Query() query: Mine) {
    return this.db.order.findMany({
      where: { attendeeUserId: user.id, eventId: query.eventId }, select: summary, ...page(query),
      orderBy: [{ placedAt: 'desc' }, { id: 'asc' }],
    });
  }

  @Get('me/active-order')
  activeOrder(@CurrentUser() user: AuthenticatedUser, @Query('eventId', ParseUUIDPipe) eventId: string) {
    return this.db.order.findFirst({
      where: { eventId, attendeeUserId: user.id, status: { in: [...active,'READY_FOR_PICKUP'] }, paymentStatus: 'SIMULATED_PAID' },
      orderBy: { placedAt: 'desc' }, select: summary,
    });
  }

  @Get('orders/:orderCode')
  @RequireScope('order')
  @eventSelector()
  trackOrder(@Param('orderCode') _code: string, @AuthorizedResource() { order, accessAs }: Access) {
    return this.db.order.findUniqueOrThrow({
      where: { id: order.id }, select: {
        ...summary, pickupPin: accessAs === 'ATTENDEE',
        statusHistory: { select: { fromStatus: true, toStatus: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
      },
    });
  }

  @Post('orders/:orderCode/cancel')
  @HttpCode(200)
  @RequireScope('order')
  @eventSelector()
  cancelOrder(@Param('orderCode') _code: string, @AuthorizedResource() { order }: Access,
    @CurrentUser() user: AuthenticatedUser, @Body() input: Cancel) {
    return this.fulfilment.move(order.id, { role: 'ATTENDEE', id: user.id },
      { toStatus: 'CANCELLED', expectedVersion: input.expectedVersion ?? order.version, reason: input.reason });
  }

  @Post('orders/:orderCode/demo-advance')
  @HttpCode(200)
  @RequireScope('order')
  @pinLimit()
  @eventSelector()
  demoAdvance(@Param('orderCode') _code: string, @AuthorizedResource() { order }: Access,
    @CurrentUser() user: AuthenticatedUser, @Body() input: Advance) {
    if (!getEnv().DEMO_MODE) throw DomainException.demoDisabled();
    const next: Partial<Record<OrderStatus, OrderStatus>> = {
      PLACED: 'ACCEPTED', ACCEPTED: 'PREPARING', PREPARING: 'READY_FOR_PICKUP', READY_FOR_PICKUP: 'COMPLETED',
    };
    const toStatus = next[order.status];
    if (!toStatus) throw problem('ORDER_STATE_CONFLICT', 'Order is terminal.');
    return this.fulfilment.move(order.id, { role: 'DEMO', id: user.id }, { ...input, toStatus });
  }

  @Get('vendor/bookings/:bookingId/orders')
  @RequireScope('booking')
  orderQueue(@Param('bookingId') vendorBookingId: string, @Query() query: Queue) {
    const tabs: Record<Queue['tab'], OrderStatus[]> = { active, ready: ['READY_FOR_PICKUP'], completed: ['COMPLETED'] };
    return this.db.order.findMany({
      where: { vendorBookingId, status: { in: tabs[query.tab] }, paymentStatus: 'SIMULATED_PAID' },
      select: { ...summary, customerNameSnapshot: true, pinLockedAt: true }, ...page(query),
      orderBy: [{ placedAt: query.tab === 'completed' ? 'desc' : 'asc' }, { id: 'asc' }],
    });
  }

  @Post('vendor/orders/:orderId/transition')
  @HttpCode(200)
  @RequireScope('order')
  @pinLimit()
  transitionOrder(@Param('orderId', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser,
    @Body() input: Transition) {
    return this.fulfilment.move(id, { role: 'VENDOR', id: user.id }, input);
  }

  @Post('organiser/orders/:orderId/pin-override')
  @HttpCode(200)
  @RequireScope('order')
  @pinLimit()
  overridePin(@Param('orderId', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser, @Body() input: Override) {
    return this.fulfilment.move(id, { role: 'ORGANISER', id: user.id }, { ...input, toStatus: 'COMPLETED' });
  }

  @Get('vendor/bookings/:bookingId/settlement')
  @RequireScope('booking')
  async settlement(@Param('bookingId') vendorBookingId: string) {
    const totals = await this.db.order.aggregate({
      where: { ...paid, vendorBookingId }, _count: true,
      _sum: { subtotalPaise: true, commissionPaise: true, netVendorPaise: true },
    });
    return { label: 'Simulated T+1 Preview', orderCount: totals._count, grossSalesPaise: totals._sum.subtotalPaise ?? 0,
      commissionPaise: totals._sum.commissionPaise ?? 0, netSettlementPaise: totals._sum.netVendorPaise ?? 0 };
  }

  @Get('vendor/bookings/:bookingId/item-performance')
  @RequireScope('booking')
  async itemPerformance(@Param('bookingId') vendorBookingId: string, @Query() query: Page) {
    const rows = await this.db.orderItem.groupBy({
      by: ['eventMenuItemId','itemNameSnapshot'], where: { order: { ...paid, vendorBookingId } },
      _sum: { quantity: true, lineTotalPaise: true }, orderBy: [{ _sum: { quantity: 'desc' } }, { eventMenuItemId: 'asc' }],
      take: query.limit, skip: query.offset,
    });
    return rows.map(row => ({ eventMenuItemId: row.eventMenuItemId, name: row.itemNameSnapshot,
      quantity: row._sum.quantity ?? 0, grossSalesPaise: row._sum.lineTotalPaise ?? 0 }));
  }

  @Get('organiser/events/:eventId/activity')
  @RequireScope('event')
  activity(@Param('eventId') eventId: string, @Query() query: Page) {
    return this.db.eventActivity.findMany({ where: { eventId }, ...page(query), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  }

  @Get('organiser/events/:eventId/dashboard')
  @RequireScope('event')
  async dashboard(@Param('eventId') eventId: string) {
    const where = { ...paid, eventId };
    const [sales, stalls, peak, activeCount, lineup] = await this.db.$transaction([
      this.db.order.aggregate({ where, _count: true, _sum: { totalPaise: true, attendeeFeePaise: true, subtotalPaise: true } }),
      this.db.vendorBooking.count({ where: { eventId, status: 'CONFIRMED' } }),
      this.db.order.groupBy({ by: ['pickupWindowId'], where, _count: true, orderBy: { _count: { id: 'desc' } }, take: 1 }),
      this.db.order.count({ where: { ...where, status: { in: [...active, 'READY_FOR_PICKUP'] } } }),
      this.db.order.groupBy({ by: ['vendorBookingId'], orderBy: { vendorBookingId: 'asc' }, where, _count: true, _sum: { subtotalPaise: true } }),
    ], { isolationLevel: 'RepeatableRead' });
    const peakWindow = peak[0] ? await this.db.pickupWindow.findUnique({
      where: { id: peak[0].pickupWindowId }, select: { startsAt: true, endsAt: true },
    }) : null;
    return { peakWindow, peakOrders: peak[0]?._count ?? 0,
      lineup: lineup.map(row => ({ bookingId: row.vendorBookingId, orders: row._count, salesPaise: row._sum?.subtotalPaise ?? 0 })),
      orderCount: sales._count, confirmedStalls: stalls, activeCount,
      grossSalesPaise: sales._sum.subtotalPaise ?? 0, totalPaidPaise: sales._sum.totalPaise ?? 0,
      attendeeFeesPaise: sales._sum.attendeeFeePaise ?? 0, peakWindowId: peak[0]?.pickupWindowId ?? null };
  }
}
