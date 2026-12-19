import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { DomainException } from '../../common/domain.exception';
import type { AuthenticatedUser } from '../../common/types/auth.types';
import { withTxRetry } from '../../common/tx-retry';
import { getEnv } from '../../config/env';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { Checkout, problem } from './cart';
import { reserve } from './inventory';
import { OrderEvents } from './order-events';

@Injectable()
export class SimulatedUpi {
  assertEnabled() {
    const env = getEnv();
    if (!env.DEMO_MODE || !env.ALLOW_SIMULATED_PAYMENTS) throw DomainException.demoDisabled();
  }

  async charge(amountPaise: number) {
    this.assertEnabled();
    return { amountPaise, providerRef: 'sim-' + randomUUID(), provider: 'SIMULATED_UPI' as const,
      isSimulated: true, settledAt: new Date(), status: 'SUCCEEDED' as const };
  }
}

async function nextCode(tx: Prisma.TransactionClient, eventId: string) {
  // Serialize allocation per event, including the last free four-digit code.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${eventId}, 0))`;
  const start = randomInt(9000);
  const [row] = await tx.$queryRaw<{ code: string }[]>`
    SELECT candidate AS code FROM generate_series(0,8999) n
    CROSS JOIN LATERAL (SELECT 'OCC-' || (1000 + ((n + ${start}::int) % 9000)) AS candidate) codes
    WHERE NOT EXISTS (SELECT 1 FROM orders WHERE event_id = ${eventId}::uuid AND order_code = candidate)
    LIMIT 1`;
  if (!row) throw problem('ORDER_CODES_EXHAUSTED', 'No free order codes for this event.');
  return row.code;
}

@Injectable()
export class CheckoutService {
  constructor(private readonly db: PrismaService, private readonly payment: SimulatedUpi,
    private readonly events: OrderEvents) {}

  create(user: AuthenticatedUser, key: string, cart: Checkout) {
    this.payment.assertEnabled();
    const userId = user.id;
    const scope = 'POST /orders';
    const canonical = JSON.stringify(cart, ['eventId','eventMenuItemId','items','paymentMethod','pickupWindowId','quantity','vendorBookingId']);
    const requestHash = createHash('sha256').update(canonical).digest('hex');
    return withTxRetry(() => this.db.$transaction(async tx => {
      const inserted = await tx.$executeRaw`
        INSERT INTO idempotency_keys (id,user_id,scope,key,request_hash,expires_at)
        VALUES (gen_random_uuid(),${userId}::uuid,${scope},${key},${requestHash},now() + interval '24 hours')
        ON CONFLICT (user_id,scope,key) DO NOTHING`;
      if (!inserted) {
        const [saved] = await tx.$queryRaw<{ request_hash: string; status: string; response_body_json: Prisma.JsonValue }[]>`
          SELECT request_hash,status,response_body_json FROM idempotency_keys
          WHERE user_id = ${userId}::uuid AND scope = ${scope} AND key = ${key} FOR UPDATE`;
        if (!saved || saved.request_hash !== requestHash) throw problem('IDEMPOTENCY_KEY_REUSED', 'Key belongs to another checkout.', 422);
        if (saved.status !== 'COMPLETED') throw problem('REQUEST_IN_PROGRESS', 'Checkout in progress.');
        return { replayed: true, body: saved.response_body_json };
      }
      const { quote, vendorId, stallCode } = await reserve(tx, cart);
      const { items, ...totals } = quote;
      const orderCode = await nextCode(tx, cart.eventId);
      const payment = await this.payment.charge(totals.totalPaise);
      if (!payment || payment.status !== 'SUCCEEDED') throw problem('PAYMENT_FAILED', 'Simulated payment failed.', 402);
      const order = await tx.order.create({ data: {
        ...totals, eventId: cart.eventId, vendorBookingId: cart.vendorBookingId, pickupWindowId: cart.pickupWindowId,
        orderCode, pickupPin: String(randomInt(1000, 10000)), attendeeUserId: userId, isDemo: true,
        customerNameSnapshot: user.fullName, stallCodeSnapshot: stallCode, paymentStatus: 'SIMULATED_PAID',
        items: { create: items }, payments: { create: payment },
        statusHistory: { create: { toStatus: 'PLACED', actorUserId: userId, actorRole: 'ATTENDEE' } },
      } });
      await this.events.record(tx, order, vendorId, true);
      const body = { id: order.id, eventId: order.eventId, orderCode, status: order.status, version: order.version,
        paymentStatus: order.paymentStatus, subtotalPaise: order.subtotalPaise, attendeeFeePaise: order.attendeeFeePaise,
        totalPaise: order.totalPaise, isDemo: true };
      await tx.idempotencyKey.update({
        where: { userId_scope_key: { userId, scope, key } },
        data: { status: 'COMPLETED', responseStatus: 201, responseBodyJson: body, orderId: order.id },
      });
      return { replayed: false, body };
    }, { maxWait: 10000, timeout: 15000 }));
  }
}
