import { fixture } from './phase3.fixture.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { CheckoutService, SimulatedUpi } from '../dist/modules/orders/checkout.service.js';
import { OrderEvents } from '../dist/modules/orders/order-events.js';
import { OutboxService } from '../dist/infrastructure/outbox/outbox.service.js';
import { loadAndValidateEnv } from '../dist/config/env.js';

const db = new PrismaClient();
after(() => db.$disconnect());
const payment = new SimulatedUpi();
const service = new CheckoutService(db, payment, new OrderEvents(new OutboxService(db)));
const user = await db.user.findUniqueOrThrow({ where: { email: 'aarav.mehta@demo.occasion.local' } });
test('concurrent replay, changed body and exactly one charge', async () => {
  const cart = await fixture(db);
  const key = randomUUID();
  const results = await Promise.all(Array.from({ length: 8 }, () => service.create(user, key, cart)));
  assert.equal(results.filter(r => !r.replayed).length, 1);
  for (const result of results) assert.deepEqual(result.body, results[0].body);
  const reordered = Object.fromEntries(Object.entries(cart).reverse());
  reordered.items = cart.items.map(line => Object.fromEntries(Object.entries(line).reverse()));
  const replay = await service.create(user, key, reordered);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.body, results[0].body);
  const orderId = results[0].body.id;
  assert.equal(await db.payment.count({ where: { orderId } }), 1);
  assert.equal(await db.order.count({ where: { eventId: cart.eventId } }), 1);
  assert.equal(await db.outboxEvent.count({ where: { aggregateId: orderId } }), 4);
  cart.items[0].quantity++;
  await assert.rejects(service.create(user, key, cart), { code: 'IDEMPOTENCY_KEY_REUSED' });
});
test('failed simulated payment rolls back the entire checkout and permits retry', async t => {
  const cart = await fixture(db, 1, 1);
  const key = randomUUID();
  const charge = t.mock.method(payment, 'charge', async () => ({ status: 'FAILED' }));
  await assert.rejects(service.create(user, key, cart), { code: 'PAYMENT_FAILED' });
  assert.equal(await db.order.count({ where: { eventId: cart.eventId } }), 0);
  assert.equal(await db.idempotencyKey.count({ where: { key } }), 0);
  assert.equal((await db.pickupWindow.findUnique({ where: { id: cart.pickupWindowId } })).reservedCount, 0);
  charge.mock.restore();
  assert.equal((await service.create(user, key, cart)).body.totalPaise, 14000);
});
test('either disabled flag prevents simulation', async () => {
  try {
    for (const flag of ['DEMO_MODE', 'ALLOW_SIMULATED_PAYMENTS']) {
      loadAndValidateEnv({ ...process.env, [flag]: 'false' });
      await assert.rejects(payment.charge(100), { code: 'DEMO_MODE_DISABLED' });
    }
  } finally { loadAndValidateEnv(); }
});
