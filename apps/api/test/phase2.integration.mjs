import 'dotenv/config';
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/infrastructure/prisma/prisma.service.js';
import { ProblemDetailsFilter } from '../dist/common/filters/problem-details.filter.js';
import { ResponseEnvelopeInterceptor } from '../dist/common/interceptors/response-envelope.interceptor.js';

if (!new URL(process.env.DATABASE_URL).pathname.endsWith('_test')) throw Error('Dedicated seeded _test database required');
process.env.OUTBOX_POLL_INTERVAL_MS = '0';
let app, db, api, org, vendor, other, attendee;
const day = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
const events = '/organiser/events';
const draft = () => ({
  organizationId: org.user.organizations[0].organizationId,
  name: 'Integration festival', slug: 'test-' + randomUUID(), venueName: 'Hall', pickupZone: 'Gate',
  startDate: day, endDate: day, dailyOpenTime: '10:00', dailyCloseTime: '11:05',
  timezone: 'Asia/Kolkata', slotIntervalMinutes: 15, expectedDailyAttendance: 500,
});
const vendorId = actor => actor.user.vendors[0].vendorId;
const call = (actor, method, path, body) => {
  const req = api[method]('/api/v1' + path);
  if (actor) req.set('Authorization', 'Bearer ' + actor.accessToken);
  return body ? req.send(body) : req;
};
const post = (actor, path, body) => call(actor, 'post', path, body);
const patch = (actor, path, body) => call(actor, 'patch', path, body);
const get = (actor, path) => call(actor, 'get', path);
const data = async (req, expected = 200) => (await req.expect(expected)).body.data;
const invite = (event, actor) => post(org, events + '/' + event.id + '/bookings', { vendorId: vendorId(actor) });
const respond = (actor, id, status) => post(actor, '/vendor/bookings/' + id + '/respond', { status });
const confirm = (id, stallCode, slotCapacityOverride) =>
  post(org, '/organiser/bookings/' + id + '/confirm', { stallCode, collectionPoint: 'Gate', slotCapacityOverride });
const cancel = id => post(org, '/organiser/bookings/' + id + '/cancel');
async function race(first, second, success = 200) {
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map(r => r.status).sort(), [success, 409]);
  return results.find(r => r.status === success).body.data;
}

before(async () => {
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  await app.listen(0, '127.0.0.1');
  db = app.get(PrismaService);
  api = request(app.getHttpServer());
  [org, vendor, other, attendee] = await Promise.all(
    ['organiser','vendor_bombay','vendor_dosa','attendee_aarav'].map(persona =>
      data(post(null, '/auth/demo-login', { persona }))),
  );
});
after(async () => app?.close());

it('protects draft CRUD, rejects foreign tenants, invalid dates and premature publishing', async () => {
  await post(null, events, draft()).expect(401);
  await post(attendee, events, draft()).expect(404);
  await post(org, events, { ...draft(), organizationId: randomUUID() }).expect(404);
  await post(org, events, { ...draft(), dailyCloseTime: '09:00' }).expect(400);
  const input = draft();
  const event = await data(post(org, events, input), 201);
  await post(org, events, input).expect(409);
  const path = events + '/' + event.id;
  await get(null, '/events/' + event.slug + '/public').expect(404);
  await patch(vendor, path, { name: 'Denied' }).expect(404);
  await patch(org, path, { organizationId: randomUUID() }).expect(400);
  await patch(org, path, { name: 'Edited' }).expect(200);
  assert.equal((await data(get(org, path))).name, 'Edited');
  await post(org, path + '/publish').expect(409);
  await call(org, 'delete', path).expect(200);
  await invite(event, vendor).expect(409);
});

it('enforces terminal declines and vendor withdrawal after acceptance', async () => {
  const event = await data(post(org, events, draft()), 201);
  const a = await data(invite(event, vendor), 201);
  await respond(vendor, a.id, 'CANCELLED').expect(409);
  await respond(vendor, a.id, 'DECLINED').expect(200);
  await respond(vendor, a.id, 'ACCEPTED').expect(409);
  await invite(event, vendor).expect(409);
  const b = await data(invite(event, other), 201);
  await respond(other, b.id, 'ACCEPTED').expect(200);
  await respond(other, b.id, 'CANCELLED').expect(200);
  await confirm(b.id, 'A').expect(409);
});

it('serializes invitations, responses and confirmations, isolates pricing, stock and pickup capacity', async () => {
  const event = await data(post(org, events, draft()), 201);
  const path = events + '/' + event.id;
  const profile = await data(get(vendor, '/vendor/profile'));
  await get(vendor, '/vendor/profile?vendorId=' + vendorId(other)).expect(404);
  const vendors = await data(get(org, path + '/vendor-discovery?minCapacity=1'));
  assert.ok(vendors.some(v => v.id === profile.id));
  assert.ok(vendors.every(v => !('payoutAccountLabel' in v)));
  const a = await race(invite(event, vendor), invite(event, vendor), 201);
  const b = await data(invite(event, other), 201);
  assert.ok((await data(get(vendor, '/vendor/booking-requests'))).some(row => row.id === a.id));
  await confirm(a.id, 'A').expect(409);
  await respond(other, a.id, 'ACCEPTED').expect(404);
  await race(respond(vendor, a.id, 'ACCEPTED'), respond(vendor, a.id, 'ACCEPTED'));
  await respond(other, b.id, 'ACCEPTED').expect(200);
  await post(vendor, '/organiser/bookings/' + a.id + '/confirm', { stallCode: 'A', collectionPoint: 'G' }).expect(404);
  await race(confirm(a.id, 'A'), confirm(a.id, 'A'));
  await confirm(b.id, 'a').expect(409);
  assert.equal(await db.pickupWindow.count({ where: { vendorBookingId: b.id } }), 0);
  await confirm(b.id, 'B', 7).expect(200);
  await patch(org, path, { dailyCloseTime: '12:00' }).expect(409);
  await race(post(org, path + '/publish'), post(org, path + '/publish'));
  const qr = await data(get(org, path + '/qr'));
  assert.ok(qr.url.endsWith('/events/' + event.slug));
  assert.match(qr.qrDataUrl, /^data:image\/png;base64,/);
  const publicPath = '/events/' + event.slug;
  assert.equal((await data(get(null, publicPath + '/public'))).bookings.length, 2);
  const stall = publicPath + '/stalls/' + a.id;
  const slots = await data(get(null, stall + '/pickup-windows?date=' + day));
  assert.equal(slots.length, 4);
  assert.equal(slots[0].startsAt, day + 'T04:30:00.000Z');
  assert.equal(slots[0].maxCapacity, Math.max(1, Math.floor(profile.capacityPerHour / 4)));
  await db.pickupWindow.update({ where: { id: slots[0].id }, data: { reservedCount: 3 } });
  await patch(vendor, '/vendor/profile', { capacityPerHour: 8 }).expect(200);
  const changed = await data(get(null, stall + '/pickup-windows'));
  assert.deepEqual(changed.map(w => w.maxCapacity), [3,2,2,2]);
  await patch(vendor, '/vendor/profile', { capacityPerHour: profile.capacityPerHour }).expect(200);
  const booking = '/vendor/bookings/' + a.id;
  const items = await data(get(vendor, booking + '/menu-stock'));
  assert.ok(items.length);
  const item = items[0];
  assert.equal(item.eventPricePaise, item.menuItem.basePricePaise);
  const edit = booking + '/menu-items/' + item.id;
  const changes = { expectedVersion: item.version, stockRemaining: 0, isAvailable: false, eventPricePaise: 12345 };
  await patch(other, edit, changes).expect(404);
  await patch(other, '/vendor/bookings/' + b.id + '/menu-items/' + item.id, changes).expect(404);
  await patch(vendor, edit, { ...changes, stockRemaining: -1 }).expect(400);
  await race(patch(vendor, edit, changes), patch(vendor, edit, changes));
  const menu = await data(get(null, stall + '/menu'));
  assert.equal(menu.eventMenuItems[0].eventPricePaise, 12345);
  assert.equal(menu.eventMenuItems[0].isAvailable, false);
  assert.ok((await data(get(null, publicPath + '/catalog'))).some(row => row.id === item.id && row.stockRemaining === 0));
  await cancel(a.id).expect(200);
  await cancel(a.id).expect(409);
  await get(null, stall + '/menu').expect(404);
  assert.equal(await db.pickupWindow.count({ where: { vendorBookingId: a.id, status: 'CLOSED' } }), 4);
  assert.equal(await db.eventActivity.count({ where: { vendorBookingId: a.id, type: 'BOOKING_CONFIRMED' } }), 1);
  assert.ok(await db.outboxEvent.count({ where: { aggregateId: a.id, eventName: 'menu_item.availability_changed' } }));
});

it('allows only one concurrent stall claim and handles a spring-forward day and a capacity override', async () => {
  const year = new Date().getUTCFullYear() + 1;
  const march = new Date(Date.UTC(year, 2, 8));
  march.setUTCDate(8 + (7 - march.getUTCDay()) % 7);
  const startDate = march.toISOString().slice(0, 10);
  const endDate = new Date(march.getTime() + 86400000).toISOString().slice(0, 10);
  const event = await data(post(org, events, {
    ...draft(), timezone: 'America/New_York', startDate, endDate,
    dailyOpenTime: '01:00', dailyCloseTime: '04:00', slotIntervalMinutes: 30,
  }), 201);
  const a = await data(invite(event, vendor), 201);
  const b = await data(invite(event, other), 201);
  await respond(vendor, a.id, 'ACCEPTED').expect(200);
  await respond(other, b.id, 'ACCEPTED').expect(200);
  const winner = await race(confirm(a.id, 'X', 7), confirm(b.id, 'x', 7));
  const actor = winner.id === a.id ? vendor : other;
  const profile = await data(get(actor, '/vendor/profile'));
  await patch(actor, '/vendor/profile', { capacityPerHour: 12 }).expect(200);
  const rows = await db.pickupWindow.findMany({ where: { eventId: event.id } });
  assert.equal(rows.length, 10);
  assert.ok(rows.every(row => row.vendorBookingId === winner.id && row.maxCapacity === 7));
  await patch(actor, '/vendor/profile', { capacityPerHour: profile.capacityPerHour }).expect(200);
});
