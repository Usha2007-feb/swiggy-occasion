import { fixture } from './phase3.fixture.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient, OrderStatus } from '@prisma/client';
import { CheckoutService, SimulatedUpi } from '../dist/modules/orders/checkout.service.js';
import { FulfilmentService } from '../dist/modules/orders/fulfilment.service.js';
import { OrderEvents } from '../dist/modules/orders/order-events.js';
import { OutboxService } from '../dist/infrastructure/outbox/outbox.service.js';

const db = new PrismaClient();
after(() => db.$disconnect());
const events = new OrderEvents(new OutboxService(db));
const checkout = new CheckoutService(db, new SimulatedUpi(), events);
const service = new FulfilmentService(db, events);
const user = email => db.user.findUniqueOrThrow({ where: { email: email + '@demo.occasion.local' } });
const attendee = await user('aarav.mehta');
const vendor = { role: 'VENDOR', id: (await user('bombay.vendor')).id };
const get = id => db.order.findUniqueOrThrow({ where: { id } });
async function create() {
  const cart = await fixture(db, 1, 1);
  const { body } = await checkout.create(attendee, randomUUID(), cart);
  return get(body.id);
}

test('combined transition, concurrent PIN failures, lockout and actor audit', async () => {
  const { id, pickupPin } = await create();
  const move = (toStatus, expectedVersion, extra = {}) => service.move(id, vendor, { toStatus, expectedVersion, ...extra });
  await assert.rejects(move('COMPLETED', 1, { pickupPin }), { code: 'ORDER_STATE_CONFLICT' });
  await move('PREPARING', 1);
  await assert.rejects(move('READY_FOR_PICKUP', 1), { code: 'ORDER_STATE_CONFLICT' });
  await move('READY_FOR_PICKUP', 2);
  const failed = await Promise.allSettled(Array.from({ length: 5 }, () => move('COMPLETED', 3, { pickupPin: '0000' })));
  assert.equal(failed.filter(r => r.reason?.code === 'PIN_INVALID').length, 4);
  assert.equal(failed.filter(r => r.reason?.code === 'PIN_LOCKED').length, 1);
  assert.equal((await get(id)).pinAttempts, 5);
  await assert.rejects(move('COMPLETED', 3, { pickupPin }), { code: 'PIN_LOCKED' });
  await assert.rejects(move('COMPLETED', 3, { pinOverrideReason: ' ' }), { code: 'PIN_OVERRIDE_REASON_REQUIRED' });
  await move('COMPLETED', 3, { pinOverrideReason: 'Verified receipt' });
  const saved = await get(id);
  assert.equal(saved.pinOverrideByUserId, vendor.id);
  assert.ok(saved.pinOverrideAt);
  const history = await db.orderStatusHistory.findMany({ where: { orderId: id } });
  assert.equal(history.length, 5);
  assert.ok(history.some(h => h.fromStatus === 'ACCEPTED' && h.toStatus === 'PREPARING'));
  assert.ok(history.some(h => h.actorUserId === vendor.id && h.note === 'Verified receipt'));
});

test('two expiry sweeps release once and leave paid orders alone', async () => {
  const pending = await create();
  const paid = await create();
  const reservationExpiresAt = new Date(Date.now() - 10000);
  await db.order.update({ where: { id: pending.id }, data: {
    reservationExpiresAt, paymentStatus: 'PENDING', payments: { updateMany: { where: {}, data: { status: 'INITIATED' } } },
  } });
  await db.order.update({ where: { id: paid.id }, data: { reservationExpiresAt } });
  await Promise.all([service.expire(), service.expire()]);
  assert.equal((await get(pending.id)).status, 'EXPIRED');
  assert.equal((await get(paid.id)).status, 'PLACED');
  const item = await db.eventMenuItem.findFirstOrThrow({ where: { vendorBookingId: pending.vendorBookingId } });
  assert.equal(item.stockRemaining, 1);
  assert.equal(item.soldCount, 0);
  assert.equal(item.isAvailable, true);
  assert.equal((await db.pickupWindow.findUnique({ where: { id: pending.pickupWindowId } })).reservedCount, 0);
  assert.equal(await db.orderStatusHistory.count({ where: { orderId: pending.id, toStatus: 'EXPIRED' } }), 1);
});

test('vendor transition matrix rejects every invalid destination without changing the version', async () => {
  const allowed = {
    PLACED: ['ACCEPTED', 'PREPARING', 'CANCELLED'],
    ACCEPTED: ['PREPARING', 'CANCELLED'],
    PREPARING: ['READY_FOR_PICKUP'],
    READY_FOR_PICKUP: ['COMPLETED'],
    COMPLETED: [], CANCELLED: [], EXPIRED: [],
  };
  for (const path of [['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'COMPLETED'], ['CANCELLED']]) {
    const { id, pickupPin } = await create();
    for (const next of [...path, null]) {
      const { status, version } = await get(id);
      const move = toStatus => service.move(id, vendor, { toStatus, expectedVersion: version, pickupPin });
      for (const target of Object.values(OrderStatus)) {
        if (!allowed[status].includes(target)) {
          await assert.rejects(move(target), { code: 'ORDER_STATE_CONFLICT' }, status + ' -> ' + target);
        }
      }
      assert.equal((await get(id)).version, version);
      if (next) {
        await move(next);
        assert.equal((await get(id)).status, next);
      }
    }
  }
});
