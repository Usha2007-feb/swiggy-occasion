import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Event, Prisma, VendorBooking } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { DomainException } from '../../common/domain.exception';
import { withTxRetry } from '../../common/tx-retry';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { Confirm, CreateEvent, EditEvent, EditItem, EditProfile, Invite, Respond } from './marketplace.dto';

type Tx = Prisma.TransactionClient;
const editable = ['DRAFT', 'PUBLISHED', 'LIVE'];

@Injectable()
export class MarketplaceService {
  constructor(private readonly db: PrismaService, private readonly outbox: OutboxService) {}

  private transaction<T>(work: (tx: Tx) => Promise<T>) {
    return withTxRetry(() => this.db.$transaction(work, { isolationLevel: 'Serializable' }));
  }

  private validate(event: Event) {
    const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    if (event.startDate.getUTCFullYear() < 1 || event.startDate > event.endDate ||
        minutes(event.dailyCloseTime) - minutes(event.dailyOpenTime) < event.slotIntervalMinutes) {
      throw new BadRequestException('Invalid dates or insufficient time for a pickup window.');
    }
  }

  create(input: CreateEvent, isDemo: boolean) {
    const base = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return this.transaction(async tx => {
      const event = await tx.event.create({ data: {
        ...input, isDemo, slug: input.slug ?? (base || 'event') + '-' + randomUUID(),
        startDate: new Date(input.startDate), endDate: new Date(input.endDate),
      } });
      this.validate(event);
      return event;
    });
  }

  edit(id: string, input: EditEvent) {
    return this.transaction(async tx => {
      const current = await tx.event.findUniqueOrThrow({ where: { id } });
      if (current.status !== 'DRAFT') throw new ConflictException('Only drafts can be edited.');
      const data = {
        ...input, startDate: input.startDate ? new Date(input.startDate) : current.startDate,
        endDate: input.endDate ? new Date(input.endDate) : current.endDate,
      };
      const event = await tx.event.update({ where: { id }, data });
      this.validate(event);
      const schedule = ['startDate','endDate','timezone','dailyOpenTime','dailyCloseTime','slotIntervalMinutes'] as const;
      if (schedule.some(key => String(event[key]) !== String(current[key])) &&
          await tx.vendorBooking.count({ where: { eventId: id, status: 'CONFIRMED' } })) {
        throw new ConflictException('Confirmed stalls already have a pickup schedule.');
      }
      return event;
    });
  }

  archive(id: string) {
    return this.transaction(async tx => {
      const event = await tx.event.findUniqueOrThrow({ where: { id } });
      if (event.status !== 'DRAFT' || await tx.vendorBooking.count({
        where: { eventId: id, status: { in: ['REQUESTED','ACCEPTED','CONFIRMED'] } },
      })) throw new ConflictException('Only drafts without active bookings can be archived.');
      return tx.event.update({ where: { id }, data: { status: 'ARCHIVED' } });
    });
  }

  publish(id: string) {
    return this.transaction(async tx => {
      const event = await tx.event.findUniqueOrThrow({ where: { id } });
      this.validate(event);
      const ready = await tx.vendorBooking.count({ where: {
        eventId: id, status: 'CONFIRMED',
        pickupWindows: { some: { status: 'OPEN', startsAt: { gt: new Date() } } },
      } });
      if (event.status !== 'DRAFT' || !ready) throw new ConflictException('A draft needs a confirmed stall with future windows.');
      const published = await tx.event.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
      await this.activity(tx, published, 'EVENT_PUBLISHED');
      return published;
    });
  }

  private async activity(tx: Tx, event: Event, type: string, booking?: VendorBooking) {
    const activity = await tx.eventActivity.create({ data: {
      eventId: event.id, vendorBookingId: booking?.id, type, title: type.replaceAll('_', ' '), isDemo: event.isDemo,
    } });
    const organiser = 'event:' + event.id + ':organiser';
    await this.outbox.enqueue(tx, {
      aggregateType: 'event', aggregateId: event.id, eventName: 'event.activity_appended',
      rooms: [organiser], payload: { eventId: event.id, activityId: activity.id },
    });
    if (!booking) return;
    const rooms = [organiser, 'vendor:' + booking.vendorId + ':ops'];
    if (booking.confirmedAt) rooms.push('event:' + event.id + ':public', 'stall:' + booking.id);
    await this.outbox.enqueue(tx, {
      aggregateType: 'booking', aggregateId: booking.id, eventName: 'booking.status_changed', rooms,
      payload: { bookingId: booking.id, eventId: event.id, status: booking.status, version: booking.version },
    });
  }

  invite(eventId: string, input: Invite, requestedByUserId: string) {
    return this.transaction(async tx => {
      const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
      if (!editable.includes(event.status)) throw new ConflictException('Event closed.');
      await tx.vendor.findUniqueOrThrow({ where: { id: input.vendorId } });
      const booking = await tx.vendorBooking.create({ data: { ...input, eventId, requestedByUserId, isDemo: event.isDemo } });
      await this.activity(tx, event, 'BOOKING_REQUESTED', booking);
      return booking;
    });
  }

  transition(id: string, action: Respond | Confirm | 'withdraw') {
    return this.transaction(async tx => {
      const current = await tx.vendorBooking.findUniqueOrThrow({ where: { id }, include: { event: true } });
      const { event, status } = current;
      if (!editable.includes(event.status)) throw new ConflictException('Event closed.');
      let data: Prisma.VendorBookingUpdateInput;
      if (action === 'withdraw') {
        if (!['REQUESTED','ACCEPTED','CONFIRMED'].includes(status)) throw new ConflictException('Booking is terminal.');
        data = { status: 'CANCELLED' };
      } else if ('status' in action) {
        const required = action.status === 'CANCELLED' ? 'ACCEPTED' : 'REQUESTED';
        if (status !== required) throw new ConflictException('Invalid vendor response.');
        data = { status: action.status, respondedAt: new Date() };
      } else {
        if (status !== 'ACCEPTED') throw new ConflictException('Vendor acceptance required.');
        data = { ...action, stallCode: action.stallCode.toUpperCase(), status: 'CONFIRMED', confirmedAt: new Date() };
      }
      const booking = await tx.vendorBooking.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
      if (booking.status === 'CONFIRMED') await this.seedStall(tx, event, booking);
      if (status === 'CONFIRMED') {
        await tx.pickupWindow.updateMany({
          where: { vendorBookingId: id, endsAt: { gt: new Date() } }, data: { status: 'CLOSED' },
        });
        const active = await tx.order.findMany({
          where: { vendorBookingId: id, status: { notIn: ['COMPLETED','CANCELLED','EXPIRED'] } },
          select: { id: true },
        });
        if (active.length) await tx.eventActivity.createMany({ data: active.map(order => ({
          eventId: event.id, vendorBookingId: id, orderId: order.id, type: 'ORDER_REVIEW_REQUIRED',
          title: 'Cancelled stall — review order and refund', isDemo: event.isDemo,
        })) });
      }
      await this.activity(tx, event, 'BOOKING_' + booking.status, booking);
      return booking;
    });
  }

  private async seedStall(tx: Tx, event: Event, booking: VendorBooking) {
    this.validate(event);
    const vendor = await tx.vendor.findUniqueOrThrow({
      where: { id: booking.vendorId }, include: { menuItems: { where: { isActive: true } } },
    });
    await tx.eventMenuItem.createMany({ data: vendor.menuItems.map(item => ({
      vendorBookingId: booking.id, menuItemId: item.id, eventPricePaise: item.basePricePaise,
    })) });
    const capacity = booking.slotCapacityOverride ?? Math.max(1, Math.floor(vendor.capacityPerHour * event.slotIntervalMinutes / 60));
    // Convert each local day's boundaries independently so DST changes preserve elapsed slot durations.
    const count = await tx.$executeRaw`
      INSERT INTO pickup_windows (id,event_id,vendor_booking_id,service_date,starts_at,ends_at,max_capacity,updated_at)
      SELECT gen_random_uuid(), e.id, ${booking.id}::uuid, d::date, slot, slot + step, ${capacity}::int, now()
      FROM events e
      CROSS JOIN LATERAL generate_series(e.start_date::timestamp, e.end_date::timestamp, interval '1 day') days(d)
      CROSS JOIN LATERAL (SELECT make_interval(mins => e.slot_interval_minutes) AS step) duration
      CROSS JOIN LATERAL generate_series(
        (d::date + e.daily_open_time::time) AT TIME ZONE e.timezone,
        ((d::date + e.daily_close_time::time) AT TIME ZONE e.timezone) - step, step
      ) slots(slot)
      WHERE e.id = ${event.id}::uuid AND slot > now()`;
    if (!count) throw new ConflictException('No future pickup windows.');
  }

  profile(id: string, input: EditProfile) {
    return this.transaction(async tx => {
      const current = await tx.vendor.findUniqueOrThrow({ where: { id } });
      if ((input.avgPriceMinPaise ?? current.avgPriceMinPaise) > (input.avgPriceMaxPaise ?? current.avgPriceMaxPaise)) {
        throw new BadRequestException('Invalid price range.');
      }
      const vendor = await tx.vendor.update({ where: { id }, data: input });
      if (vendor.capacityPerHour !== current.capacityPerHour) {
        const changed = await tx.$queryRaw<{ id: string }[]>`
          WITH revised AS (
            UPDATE pickup_windows w SET max_capacity = greatest(w.reserved_count, 1,
              floor(${vendor.capacityPerHour}::numeric * e.slot_interval_minutes / 60)::int),
              status = CASE WHEN w.reserved_count >= greatest(1, floor(${vendor.capacityPerHour}::numeric * e.slot_interval_minutes / 60)::int)
                THEN 'FULL'::"PickupWindowStatus" ELSE w.status END, updated_at = now()
            FROM vendor_bookings b JOIN events e ON e.id = b.event_id
            WHERE w.vendor_booking_id = b.id AND b.vendor_id = ${id}::uuid AND b.status = 'CONFIRMED'
              AND b.slot_capacity_override IS NULL AND w.status = 'OPEN' AND w.starts_at > now()
            RETURNING w.vendor_booking_id AS id
          ) SELECT DISTINCT id FROM revised`;
        for (const stall of changed) await this.notify(tx, stall.id, 'pickup_window.updated');
      }
      return vendor;
    });
  }

  private notify(tx: Tx, id: string, eventName: string, itemId?: string) {
    return this.outbox.enqueue(tx, {
      aggregateType: 'booking', aggregateId: id, eventName, rooms: ['stall:' + id],
      payload: { bookingId: id, ...(itemId && { eventMenuItemId: itemId }) },
    });
  }

  updateItem(bookingId: string, id: string, input: EditItem) {
    return this.transaction(async tx => {
      const { expectedVersion, ...changes } = input;
      if (!Object.values(changes).some(v => v !== undefined)) throw new BadRequestException('Missing item changes.');
      const item = await tx.eventMenuItem.findFirstOrThrow({
        where: { id, vendorBookingId: bookingId }, include: { vendorBooking: { include: { event: true } } },
      });
      if (item.version !== expectedVersion || item.vendorBooking.status !== 'CONFIRMED' ||
          !editable.includes(item.vendorBooking.event.status)) throw new ConflictException('Item changed or stall closed.');
      const updated = await tx.eventMenuItem.update({ where: { id }, data: {
        ...changes, version: { increment: 1 },
        ...(changes.isAvailable !== undefined && { autoSoldOut: false }),
        ...(changes.isAvailable === undefined && item.autoSoldOut && changes.stockRemaining !== undefined &&
          changes.stockRemaining !== 0 && { autoSoldOut: false, isAvailable: true }),
      } });
      await this.notify(tx, bookingId, 'menu_item.availability_changed', id);
      return updated;
    });
  }
}
