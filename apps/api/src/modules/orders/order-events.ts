import { Injectable } from '@nestjs/common';
import type { Order, Prisma } from '@prisma/client';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';

@Injectable()
export class OrderEvents {
  constructor(private readonly outbox: OutboxService) {}

  async record(tx: Prisma.TransactionClient, order: Order, vendorId: string, inventoryChanged: boolean) {
    const { id, eventId, vendorBookingId, status, version, pickupWindowId, isDemo } = order;
    const activity = await tx.eventActivity.create({ data: {
      eventId, vendorBookingId, orderId: id, isDemo, type: 'ORDER_' + status,
      title: order.orderCode + ' · ' + status.replaceAll('_', ' ').toLowerCase(),
    } });
    const emit = (eventName: string, rooms: string[], payload: Prisma.InputJsonObject) =>
      this.outbox.enqueue(tx, { aggregateType: 'order', aggregateId: id, eventName, rooms, payload });
    const organiser = 'event:' + eventId + ':organiser';
    await emit(status === 'PLACED' ? 'order.created' : 'order.status_changed',
      ['order:' + id, 'vendor:' + vendorId + ':ops', organiser], { orderId: id, vendorBookingId, status, version });
    await emit('event.activity_appended', [organiser], { eventId, activityId: activity.id });
    if (inventoryChanged) {
      const rooms = ['stall:' + vendorBookingId];
      await emit('pickup_window.updated', rooms, { bookingId: vendorBookingId, pickupWindowId });
      await emit('menu_item.availability_changed', rooms, { bookingId: vendorBookingId });
    }
  }
}
