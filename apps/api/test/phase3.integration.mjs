import { fixture } from './phase3.fixture.mjs';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { io } from 'socket.io-client';
import request from 'supertest';
import { createApiClient } from '../../../packages/shared/dist/index.js';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/infrastructure/prisma/prisma.service.js';
import { OutboxService } from '../dist/infrastructure/outbox/outbox.service.js';
import { ResponseEnvelopeInterceptor } from '../dist/common/interceptors/response-envelope.interceptor.js';
import { ProblemDetailsFilter } from '../dist/common/filters/problem-details.filter.js';

let app, api, db, owner, stranger, vendor, foreignVendor, org;
const call = (actor, method, path) => api[method]('/api/v1' + path).set('Authorization', 'Bearer ' + actor);
const get = (actor, path) => call(actor, 'get', path);
const post = (actor, path, body) => call(actor, 'post', path).send(body);
const checkout = (cart, key = randomUUID()) => post(owner, '/orders', cart).set('Idempotency-Key', key);
const data = async (req, expected = 200) => (await req.expect(expected)).body.data;
const transition = (actor, id, expectedVersion, toStatus, extra = {}) =>
  post(actor, '/vendor/orders/' + id + '/transition', { expectedVersion, toStatus, ...extra });
before(async () => {
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  await app.listen(0, '127.0.0.1');
  db = app.get(PrismaService);
  api = request(app.getHttpServer());
  [owner, stranger, vendor, foreignVendor, org] = await Promise.all(
    ['attendee_aarav','attendee_diya','vendor_bombay','vendor_dosa','organiser'].map(async persona =>
      (await data(api.post('/api/v1/auth/demo-login').send({ persona }))).accessToken));
});
after(() => app?.close());

test('checkout validates input, replays exactly once and prevents payment duplication', async () => {
  const cart = await fixture(db);
  const key = randomUUID();
  await api.post('/api/v1/orders').send(cart).expect(401);
  await post(owner, '/orders', cart).expect(400);
  await checkout({ ...cart, totalPaise: 0 }).expect(400);
  const other = await fixture(db);
  await checkout({ ...cart, pickupWindowId: other.pickupWindowId }).expect(409);
  await checkout({ ...cart, items: other.items }).expect(409);
  const replies = await Promise.all(Array.from({ length: 5 }, () => checkout(cart, key).expect(201)));
  assert.equal(replies.filter(r => r.headers['idempotency-replayed'] === 'true').length, 4);
  const order = replies[0].body.data;
  assert.equal(order.totalPaise, 14000);
  replies.forEach(r => assert.deepEqual(r.body.data, order));
  const client = createApiClient({ baseUrl: await app.getUrl(), headers: { Authorization: 'Bearer ' + owner } });
  const replay = await client.POST('/api/v1/orders', {
    params: { header: { 'Idempotency-Key': key } }, body: cart,
  });
  assert.equal(replay.response.headers.get('Idempotency-Replayed'), 'true');
  assert.deepEqual(replay.data.data, order);
  await checkout(other, key).expect(422);
  const receipt = { orderId: order.id };
  await post(stranger, '/payments/simulate', receipt).expect(404);
  for (let i = 0; i < 2; i++) {
    assert.equal((await data(post(owner, '/payments/simulate', receipt))).status, 'SUCCEEDED');
  }
  assert.equal(await db.payment.count({ where: receipt }), 1);
});

for (const [stock, capacity, count, success, code] of [
  [3,30,20,3,'ITEM_OUT_OF_STOCK'], [null,1,15,1,'PICKUP_WINDOW_FULL'],
]) {
  test('HTTP checkout race ' + code, async () => {
    const cart = await fixture(db, stock, capacity);
    const replies = await Promise.all(Array.from({ length: count }, () => checkout(cart)));
    assert.equal(replies.filter(r => r.status === 201).length, success);
    assert.equal(replies.filter(r => r.status === 409 && r.body.code === code).length, count - success);
    const where = { eventId: cart.eventId };
    assert.equal(await db.order.count({ where }), success);
    assert.equal(await db.payment.count({ where: { order: where } }), success);
    assert.equal((await db.pickupWindow.findFirst({ where })).reservedCount, success);
    assert.equal((await db.eventMenuItem.findFirst({ where: { vendorBookingId: cart.vendorBookingId } })).soldCount, success);
  });
}

test('cancellation refunds once, reopens the window and respects manual sold out', async () => {
  const cart = await fixture(db, 1, 1);
  const order = await data(checkout(cart), 201);
  const path = '/orders/' + order.id + '/cancel';
  await post(stranger, path, {}).expect(404);
  const itemId = cart.items[0].eventMenuItemId;
  await call(vendor, 'patch', '/vendor/bookings/' + cart.vendorBookingId + '/menu-items/' + itemId)
    .send({ expectedVersion: 2, isAvailable: false }).expect(200);
  const replies = await Promise.all([post(owner, path, {}), post(owner, path, {})]);
  assert.deepEqual(replies.map(r => r.status).sort(), [200,409]);
  const item = await db.eventMenuItem.findUnique({ where: { id: itemId } });
  assert.equal(item.isAvailable, false);
  assert.equal(item.stockRemaining, 1);
  assert.equal(item.soldCount, 0);
  assert.equal((await db.payment.findFirst({ where: { orderId: order.id } })).status, 'REFUNDED');
  assert.equal((await db.pickupWindow.findUnique({ where: { id: cart.pickupWindowId } })).status, 'OPEN');
  assert.equal((await data(get(vendor, '/vendor/bookings/' + cart.vendorBookingId + '/settlement'))).orderCount, 0);
});

test('private tracking, authenticated realtime handoff, settlement and dashboard', async t => {
  const cart = await fixture(db);
  const order = await data(checkout(cart), 201);
  const path = '/orders/' + order.orderCode + '?eventId=' + order.eventId;
  await get(stranger, path).expect(404);
  await get(foreignVendor, path).expect(404);
  const details = await data(get(owner, path));
  assert.match(details.pickupPin, /^[0-9]{4}$/);
  for (const actor of [vendor, org]) assert.equal((await data(get(actor, path))).pickupPin, undefined);
  assert.equal((await data(get(owner, '/me/active-order?eventId=' + order.eventId))).id, order.id);
  const booking = '/vendor/bookings/' + cart.vendorBookingId;
  const queue = await data(get(vendor, booking + '/orders?tab=active'));
  assert.equal(queue[0].id, order.id);
  assert.equal(queue[0].pickupPin, undefined);
  await get(foreignVendor, booking + '/orders').expect(404);
  await transition(foreignVendor, order.id, 1, 'ACCEPTED').expect(404);
  await transition(owner, order.id, 1, 'ACCEPTED').expect(404);
  await transition(vendor, order.id, 1, 'READY_FOR_PICKUP').expect(409);
  const socket = io(await app.getUrl(), { transports: ['websocket'], auth: { token: owner }, reconnection: false });
  t.after(() => socket.close());
  await once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
  assert.ok((await socket.timeout(5000).emitWithAck('join_room', { room: 'order:' + order.id })).ok);
  const received = once(socket, 'order.status_changed', { signal: AbortSignal.timeout(10000) });
  await transition(vendor, order.id, 1, 'PREPARING').expect(200);
  await app.get(OutboxService).processPendingBatch(1000);
  const [message] = await received;
  assert.equal(message.status, 'PREPARING');
  assert.equal(message.pickupPin, undefined);
  await post(owner, '/orders/' + order.id + '/cancel', {}).expect(409);
  await transition(vendor, order.id, 2, 'READY_FOR_PICKUP').expect(200);
  await transition(vendor, order.id, 3, 'COMPLETED').expect(400);
  await transition(vendor, order.id, 3, 'COMPLETED', { pickupPin: '0000' }).expect(400);
  await transition(vendor, order.id, 3, 'COMPLETED', { pickupPin: details.pickupPin }).expect(200);
  await transition(vendor, order.id, 3, 'COMPLETED', { pickupPin: details.pickupPin }).expect(409);
  assert.equal((await data(get(vendor, booking + '/orders?tab=completed')))[0].id, order.id);
  const settlement = await data(get(vendor, booking + '/settlement'));
  assert.equal(settlement.grossSalesPaise, 12500);
  assert.equal(settlement.netSettlementPaise, 11875);
  assert.equal((await data(get(vendor, booking + '/item-performance')))[0].quantity, 1);
  const event = '/organiser/events/' + order.eventId;
  assert.equal((await data(get(org, event + '/dashboard'))).totalPaidPaise, 14000);
  assert.ok((await data(get(org, event + '/activity'))).some(a => a.type === 'ORDER_COMPLETED'));
  await get(owner, event + '/dashboard').expect(404);
});

test('demo advancement is owner-only and preserves handover checks', async () => {
  const order = await data(checkout(await fixture(db)), 201);
  const path = '/orders/' + order.id + '/demo-advance';
  await post(stranger, path, { expectedVersion: 1 }).expect(404);
  for (const expectedVersion of [1,2,3]) await post(owner, path, { expectedVersion }).expect(200);
  await post(owner, path, { expectedVersion: 4 }).expect(400);
  const override = '/organiser/orders/' + order.id + '/pin-override';
  const input = { expectedVersion: 4, pinOverrideReason: 'Verified receipt' };
  await post(owner, override, input).expect(404);
  await post(org, override, input).expect(200);
});

test('vendor cancellation after acceptance restores stock while attendee cancellation is blocked', async () => {
  const cart = await fixture(db, 1, 1);
  const order = await data(checkout(cart), 201);
  await transition(vendor, order.id, 1, 'ACCEPTED').expect(200);
  await post(owner, '/orders/' + order.id + '/cancel', {}).expect(409);
  await transition(vendor, order.id, 2, 'CANCELLED', { reason: 'Unable to prepare' }).expect(200);
  const item = await db.eventMenuItem.findFirstOrThrow({ where: { vendorBookingId: cart.vendorBookingId } });
  assert.equal(item.isAvailable, true);
  assert.equal(item.stockRemaining, 1);
  await checkout(cart).expect(201);
});

test('same event-local code in two events requires an unambiguous selector', async () => {
  const first = await data(checkout(await fixture(db)), 201);
  const second = await data(checkout(await fixture(db)), 201);
  await db.order.update({ where: { id: second.id }, data: { orderCode: first.orderCode } });
  const path = '/orders/' + first.orderCode;
  await get(owner, path).expect(409);
  assert.equal((await data(get(owner, path + '?eventId=' + second.eventId))).id, second.id);
  await get(stranger, path).expect(404);
});
