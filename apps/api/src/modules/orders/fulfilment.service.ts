import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { DomainException } from '../../common/domain.exception';
import { withTxRetry } from '../../common/tx-retry';
import { getEnv } from '../../config/env';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { problem } from './cart';
import { release } from './inventory';
import { OrderEvents } from './order-events';

const allowed: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'PREPARING', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY_FOR_PICKUP'],
  READY_FOR_PICKUP: ['COMPLETED'],
  COMPLETED: [], CANCELLED: [], EXPIRED: [],
};
const conflict = () => problem('ORDER_STATE_CONFLICT', 'Order changed or transition is invalid.');
interface Command {
  toStatus: OrderStatus;
  expectedVersion: number;
  pickupPin?: string;
  pinOverrideReason?: string;
  reason?: string;
}
type Actor = { role: 'ATTENDEE' | 'VENDOR' | 'ORGANISER' | 'DEMO'; id: string } | { role: 'SYSTEM'; id?: never };

@Injectable()
export class FulfilmentService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private readonly logger = new Logger(FulfilmentService.name);
  constructor(private readonly db: PrismaService, private readonly events: OrderEvents) {}

  onModuleInit() {
    this.timer = setInterval(async () => {
      if (this.running) return;
      this.running = true;
      try { await this.expire(); }
      catch { this.logger.error('Reservation sweep failed'); }
      finally { this.running = false; }
    }, 30000);
    this.timer.unref();
  }

  onModuleDestroy() { clearInterval(this.timer); }

  async expire() {
    const due = await this.db.order.findMany({
      where: { paymentStatus: 'PENDING', status: 'PLACED', reservationExpiresAt: { lte: new Date() } },
      orderBy: { reservationExpiresAt: 'asc' }, take: 100, select: { id: true, version: true },
    });
    for (const row of due) {
      try {
        await this.move(row.id, { role: 'SYSTEM' }, { toStatus: 'EXPIRED', expectedVersion: row.version });
      } catch (err) {
        if (err instanceof DomainException && err.code === 'ORDER_STATE_CONFLICT') continue;
        this.logger.error('Unable to expire order ' + row.id);
      }
    }
  }

  async move(id: string, actor: Actor, command: Command) {
    const result = await withTxRetry(() => this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.order.findUniqueOrThrow({ where: { id }, include: {
        items: true, vendorBooking: { select: { vendorId: true } }, event: { select: { organizationId: true } },
      } });
      const { status, version, attendeeUserId } = order;
      const { toStatus, expectedVersion, pickupPin, pinOverrideReason, reason } = command;
      const now = new Date();
      const vendorId = order.vendorBooking.vendorId;
      let override = false;
      if (actor.role === 'VENDOR') {
        const member = await tx.vendorMember.findUnique({
          where: { vendorId_userId: { userId: actor.id, vendorId } },
        });
        if (!member) throw DomainException.notFound();
        if (pinOverrideReason !== undefined) {
          if (member.role !== 'OWNER') throw DomainException.forbidden();
          override = true;
        }
      } else if (actor.role === 'ORGANISER') {
        const member = await tx.organizationMember.findFirst({
          where: { organizationId: order.event.organizationId, userId: actor.id, role: { in: ['OWNER','ORGANISER'] } },
        });
        if (!member) throw DomainException.notFound();
        override = true;
      } else if (actor.role !== 'SYSTEM') {
        if (attendeeUserId !== actor.id) throw DomainException.notFound();
        if (actor.role === 'ATTENDEE' && (toStatus !== 'CANCELLED' || status !== 'PLACED')) throw conflict();
        if (actor.role === 'DEMO') {
          if (!getEnv().DEMO_MODE || !order.isDemo) throw DomainException.demoDisabled();
          if (toStatus !== allowed[status][0]) throw conflict();
        }
      }
      if (version !== expectedVersion) throw conflict();
      if (actor.role === 'SYSTEM') {
        if (toStatus !== 'EXPIRED' || status !== 'PLACED' || order.paymentStatus !== 'PENDING' ||
            !order.reservationExpiresAt || order.reservationExpiresAt > now) throw conflict();
      } else if (!allowed[status].includes(toStatus) || order.paymentStatus !== 'SIMULATED_PAID') throw conflict();

      if (override && (toStatus !== 'COMPLETED' || !pinOverrideReason?.trim())) {
        throw problem('PIN_OVERRIDE_REASON_REQUIRED', 'Handover override requires a reason.', 400);
      }
      if (toStatus === 'COMPLETED' && !override) {
        if (order.pinLockedAt) throw problem('PIN_LOCKED', 'Authorized override required.', 423);
        if (!pickupPin || !/^[0-9]{4}$/.test(pickupPin)) throw problem('PIN_INVALID', 'Enter four digits.', 400);
        if (pickupPin !== order.pickupPin) {
          const locked = order.pinAttempts + 1 >= 5;
          await tx.order.update({ where: { id }, data: {
            pinAttempts: { increment: 1 }, pinLockedAt: locked ? now : null,
          } });
          // Commit the failed attempt before returning the HTTP error.
          return locked ? problem('PIN_LOCKED', 'Authorized override required.', 423)
            : problem('PIN_INVALID', 'Incorrect pickup PIN.', 400);
        }
      }

      const releasing = toStatus === 'CANCELLED' || toStatus === 'EXPIRED';
      const combined = status === 'PLACED' && toStatus === 'PREPARING';
      const data: Prisma.OrderUpdateManyMutationInput = { status: toStatus, version: { increment: 1 } };
      if (combined || toStatus === 'ACCEPTED') data.acceptedAt = now;
      if (toStatus === 'PREPARING') data.preparingAt = now;
      if (toStatus === 'READY_FOR_PICKUP') data.readyAt = now;
      if (toStatus === 'COMPLETED') data.completedAt = now;
      if (override) Object.assign(data, { pinOverrideByUserId: actor.id, pinOverrideAt: now, pinOverrideReason });
      if (releasing) {
        await release(tx, order);
        const cancelled = toStatus === 'CANCELLED';
        data.paymentStatus = cancelled ? 'REFUNDED' : 'FAILED';
        if (cancelled) {
          data.cancelledAt = now;
          data.cancelReason = reason;
        }
        await tx.payment.updateMany({
          where: { orderId: id, status: cancelled ? 'SUCCEEDED' : 'INITIATED', isSimulated: true },
          data: { status: cancelled ? 'REFUNDED' : 'FAILED' },
        });
      }
      const updated = await tx.order.updateMany({ where: { id, version, status }, data });
      if (!updated.count) throw conflict();
      const history = (fromStatus: OrderStatus, next: OrderStatus) => tx.orderStatusHistory.create({
        data: { orderId: id, fromStatus, toStatus: next, actorRole: actor.role, actorUserId: actor.id,
          note: override ? pinOverrideReason : reason, createdAt: now },
      });
      if (combined) await history(status, 'ACCEPTED');
      await history(combined ? 'ACCEPTED' : status, toStatus);
      const saved = await tx.order.findUniqueOrThrow({ where: { id } });
      await this.events.record(tx, saved, vendorId, releasing);
      return { id, status: saved.status, paymentStatus: saved.paymentStatus, version: saved.version };
    }));
    if (result instanceof DomainException) throw result;
    return result;
  }
}
