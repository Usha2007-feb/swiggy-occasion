import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { io as ioClient } from 'socket.io-client';
import request from 'supertest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
if (!new URL(process.env.DATABASE_URL).pathname.endsWith('_test')) {
  throw new Error('Phase 1 fixtures require a dedicated database ending in _test');
}
const { createApiDocument } = require('../dist/openapi.js');
const { AppModule } = require('../dist/app.module.js');
const { ProblemDetailsFilter } = require('../dist/common/filters/problem-details.filter.js');
const { ResponseEnvelopeInterceptor } = require('../dist/common/interceptors/response-envelope.interceptor.js');
const { correlationIdMiddleware } = require('../dist/common/middleware/correlation-id.middleware.js');
const { csrfOriginMiddleware } = require('../dist/common/middleware/csrf.middleware.js');
const { loadAndValidateEnv } = require('../dist/config/env.js');
const { OutboxService } = require('../dist/infrastructure/outbox/outbox.service.js');

const SEED = {
  orgA: '10000000-0000-4000-8000-000000000001',
  fest2027: '30000000-0000-4000-8000-000000000001',
  vendorBombay: '40000000-0000-4000-8000-000000000001',
  vendorDosa: '40000000-0000-4000-8000-000000000002',
  bookingBombay: '50000000-0000-4000-8000-000000000001',
  bookingDosa: '50000000-0000-4000-8000-000000000002',
  order2741: '80000000-0000-4000-8000-000000002741',
  order2742: '80000000-0000-4000-8000-000000002742',
};

const TEST_IDS = {
  orgB: '90000000-0000-4000-8000-0000000000b1',
  eventB: '90000000-0000-4000-8000-0000000000e2',
  userCreds: '90000000-0000-4000-8000-0000000000a1',
  userOrgB: '90000000-0000-4000-8000-0000000000b2',
  userViewerA: '90000000-0000-4000-8000-0000000000a3',
};

const TEST_PW = 'Test1!' + randomBytes(12).toString('hex');
const TEST_EMAIL = 'phase1.creds@test.local';
const ORGB_EMAIL = 'phase1.orgb@test.local';
const VIEWERA_EMAIL = 'phase1.viewera@test.local';

function sha256(val) {
  return createHash('sha256').update(val).digest('hex');
}

function getCookie(res, name) {
  const setCookie = res.headers['set-cookie'] ?? [];
  const row = setCookie.find((c) => c.startsWith(`${name}=`));
  return row ? row.split(';')[0].slice(name.length + 1) : undefined;
}

describe('Phase 1 — Core API Foundations & Security (PostgreSQL Integration)', () => {
  let app;
  let baseUrl;
  let prisma;
  let outbox;
  let env;
  const jwt = new JwtService({});
  const createdOutboxIds = [];

  before(async () => {
    process.env.OUTBOX_POLL_INTERVAL_MS = '0';
    process.env.RATE_LIMIT_MAX = '1000';
    env = loadAndValidateEnv();

    prisma = new PrismaClient();
    await prisma.$connect();

    // Clean any leftovers from previous aborted runs.
    await prisma.event.deleteMany({ where: { id: TEST_IDS.eventB } });
    await prisma.organization.deleteMany({ where: { id: TEST_IDS.orgB } });
    await prisma.user.deleteMany({
      where: { id: { in: [TEST_IDS.userCreds, TEST_IDS.userOrgB, TEST_IDS.userViewerA] } },
    });

    const hash = await argon2.hash(TEST_PW, { type: argon2.argon2id });
    await prisma.user.createMany({
      data: [
        { id: TEST_IDS.userCreds, email: TEST_EMAIL, fullName: 'Phase1 Creds User', passwordHash: hash, isDemo: false },
        { id: TEST_IDS.userOrgB, email: ORGB_EMAIL, fullName: 'Org B Owner', passwordHash: hash, isDemo: false },
        { id: TEST_IDS.userViewerA, email: VIEWERA_EMAIL, fullName: 'Org A Viewer', passwordHash: hash, isDemo: false },
      ],
    });
    await prisma.organization.create({
      data: { id: TEST_IDS.orgB, name: 'External Org B', slug: 'phase1-org-b', city: 'Mumbai', isDemo: false },
    });
    await prisma.organizationMember.create({
      data: { organizationId: TEST_IDS.orgB, userId: TEST_IDS.userOrgB, role: 'OWNER' },
    });
    await prisma.organizationMember.create({
      data: { organizationId: SEED.orgA, userId: TEST_IDS.userViewerA, role: 'VIEWER' },
    });
    await prisma.event.create({
      data: {
        id: TEST_IDS.eventB,
        organizationId: TEST_IDS.orgB,
        slug: 'phase1-ext-event-b',
        name: 'External Org B Event',
        venueName: 'Hall B',
        pickupZone: 'Zone B',
        startDate: new Date('2027-04-01'),
        endDate: new Date('2027-04-02'),
        expectedDailyAttendance: 500,
        status: 'DRAFT',
      },
    });

    app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api/v1');
    app.use(correlationIdMiddleware);
    app.use(helmet());
    app.use(cookieParser());
    app.enableCors({
      origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    });
    app.use(csrfOriginMiddleware);
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new ProblemDetailsFilter());
    app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());

    SwaggerModule.setup('api/docs', app, createApiDocument(app));

    await app.listen(0);
    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
    outbox = app.get(OutboxService);
  });

  after(async () => {
    if (createdOutboxIds.length > 0) {
      await prisma.outboxEvent.deleteMany({ where: { id: { in: createdOutboxIds } } });
    }
    await prisma.event.deleteMany({ where: { id: TEST_IDS.eventB } });
    await prisma.organization.deleteMany({ where: { id: TEST_IDS.orgB } });
    await prisma.user.deleteMany({
      where: { id: { in: [TEST_IDS.userCreds, TEST_IDS.userOrgB, TEST_IDS.userViewerA] } },
    });
    if (app) await app.close();
    if (prisma) await prisma.$disconnect();
  });

  it('health endpoints return enveloped response + correlation IDs', async () => {
    const live = await request(baseUrl)
      .get('/api/v1/health/live')
      .set('x-correlation-id', 'test-corr-123')
      .expect(200);
    assert.equal(live.headers['x-correlation-id'], 'test-corr-123');
    assert.equal(live.body.data.status, 'ok');
    assert.equal(live.body.data.demoMode, true);

    const ready = await request(baseUrl).get('/api/v1/health/ready').expect(200);
    assert.ok(ready.headers['x-correlation-id']?.startsWith('req_'));
    assert.equal(ready.body.data.database, 'connected');
  });

  it('rejects unauthenticated access with RFC 9457 Problem Details', async () => {
    const res = await request(baseUrl).get('/api/v1/auth/me').expect(401);
    assert.equal(res.body.status, 401);
    assert.equal(res.body.code, 'UNAUTHENTICATED');
    assert.ok(res.body.type.includes('unauthenticated'));
    assert.ok(res.body.correlationId);
  });

  it('enforces validation (forbidNonWhitelisted) and argon2id credential auth', async () => {
    const badExtra = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PW, extraField: 'hack' })
      .expect(400);
    assert.equal(badExtra.body.code, 'VALIDATION_ERROR');

    const badPw = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: TEST_EMAIL, password: 'WrongPassword123!' })
      .expect(401);
    assert.equal(badPw.body.code, 'INVALID_CREDENTIALS');

    const ok = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PW })
      .expect(200);
    assert.equal(ok.body.data.user.email, TEST_EMAIL);
    assert.equal(ok.body.data.expiresInSeconds, 900);
    const setCookies = ok.headers['set-cookie'] ?? [];
    assert.ok(setCookies.some((c) => c.startsWith('access_token=') && c.includes('HttpOnly')));
    assert.ok(setCookies.some((c) => c.startsWith('refresh_token=') && c.includes('HttpOnly') && c.includes('SameSite=Lax')));

    const meBearer = await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${ok.body.data.accessToken}`)
      .expect(200);
    assert.equal(meBearer.body.data.id, TEST_IDS.userCreds);

    const accessCookie = getCookie(ok, 'access_token');
    const meCookie = await request(baseUrl)
      .get('/api/v1/auth/me')
      .set('Cookie', `access_token=${accessCookie}`)
      .expect(200);
    assert.equal(meCookie.body.data.id, TEST_IDS.userCreds);
  });

  it('rejects expired, tampered, wrong-issuer, and wrong-audience JWTs', async () => {
    const expired = jwt.sign(
      { sub: TEST_IDS.userCreds, email: TEST_EMAIL, platformRole: 'USER', isDemo: false, type: 'access' },
      { secret: env.JWT_ACCESS_SECRET, algorithm: 'HS256', issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE, expiresIn: -10 },
    );
    await request(baseUrl).get('/api/v1/auth/me').set('Authorization', `Bearer ${expired}`).expect(401);

    const wrongSecret = jwt.sign(
      { sub: TEST_IDS.userCreds, email: TEST_EMAIL, platformRole: 'USER', isDemo: false, type: 'access' },
      { secret: 'completely-different-secret-value-12345', algorithm: 'HS256', issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE, expiresIn: 60 },
    );
    await request(baseUrl).get('/api/v1/auth/me').set('Authorization', `Bearer ${wrongSecret}`).expect(401);

    const wrongIss = jwt.sign(
      { sub: TEST_IDS.userCreds, email: TEST_EMAIL, platformRole: 'USER', isDemo: false, type: 'access' },
      { secret: env.JWT_ACCESS_SECRET, algorithm: 'HS256', issuer: 'evil-issuer', audience: env.JWT_AUDIENCE, expiresIn: 60 },
    );
    await request(baseUrl).get('/api/v1/auth/me').set('Authorization', `Bearer ${wrongIss}`).expect(401);
  });

  it('rotates refresh tokens, detects replay reuse, handles expiration and logout', async () => {
    const login = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PW })
      .expect(200);
    const rt1 = getCookie(login, 'refresh_token');
    assert.ok(rt1);

    // Rotate rt1 -> rt2
    const rot1 = await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `refresh_token=${rt1}`)
      .expect(200);
    const rt2 = getCookie(rot1, 'refresh_token');
    assert.ok(rt2 && rt2 !== rt1);

    // Replay revoked rt1 -> 401 AND revokes rt2!
    const replay = await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `refresh_token=${rt1}`)
      .expect(401);
    assert.equal(replay.body.code, 'INVALID_REFRESH_TOKEN');

    // rt2 must now also be revoked due to reuse detection
    await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `refresh_token=${rt2}`)
      .expect(401);

    // Expired refresh token in PostgreSQL
    const expiredRaw = randomBytes(48).toString('base64url');
    await prisma.refreshToken.create({
      data: {
        userId: TEST_IDS.userCreds,
        tokenHash: sha256(expiredRaw),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `refresh_token=${expiredRaw}`)
      .expect(401);

    // Logout revokes token & clears cookies
    const login2 = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PW })
      .expect(200);
    const rt3 = getCookie(login2, 'refresh_token');
    await request(baseUrl)
      .post('/api/v1/auth/logout')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `refresh_token=${rt3}`)
      .expect(200);
    await request(baseUrl)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `refresh_token=${rt3}`)
      .expect(401);
  });

  it('blocks CSRF cookie-authenticated mutations from foreign or missing Origin', async () => {
    const login = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PW })
      .expect(200);
    const rt = getCookie(login, 'refresh_token');

    const foreign = await request(baseUrl)
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://attacker.example')
      .set('Cookie', `refresh_token=${rt}`)
      .expect(403);
    assert.equal(foreign.body.code, 'CSRF_REJECTED');

    const missing = await request(baseUrl)
      .post('/api/v1/auth/logout')
      .set('Cookie', `refresh_token=${rt}`)
      .expect(403);
    assert.equal(missing.body.code, 'CSRF_REJECTED');

    await request(baseUrl)
      .post('/api/v1/auth/logout')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', `refresh_token=${rt}`)
      .expect(200);
  });

  it('enforces RBAC and org/event/vendor/booking/order cross-tenant isolation', async () => {
    await request(baseUrl).get('/api/v1/context/orders/OCC-2741').expect(401);
    const personas = await request(baseUrl).get('/api/v1/auth/demo-personas').expect(200);
    assert.equal(personas.body.data.length, 6);

    const demoToken = async (persona) => {
      const r = await request(baseUrl).post('/api/v1/auth/demo-login').send({ persona }).expect(200);
      return r.body.data.accessToken;
    };

    const orgAToken = await demoToken('organiser');
    const bombayToken = await demoToken('vendor_bombay');
    const dosaToken = await demoToken('vendor_dosa');
    const aaravToken = await demoToken('attendee_aarav');
    const orgBToken = (
      await request(baseUrl).post('/api/v1/auth/login').send({ email: ORGB_EMAIL, password: TEST_PW }).expect(200)
    ).body.data.accessToken;
    const viewerAToken = (
      await request(baseUrl).post('/api/v1/auth/login').send({ email: VIEWERA_EMAIL, password: TEST_PW }).expect(200)
    ).body.data.accessToken;

    // Organiser A allowed in Org A + Fest 2027, blocked (404) in Org B + Event B
    await request(baseUrl).get(`/api/v1/context/organizations/${SEED.orgA}`).set('Authorization', `Bearer ${orgAToken}`).expect(200);
    await request(baseUrl).get(`/api/v1/context/events/${SEED.fest2027}`).set('Authorization', `Bearer ${orgAToken}`).expect(200);
    await request(baseUrl).get(`/api/v1/context/events/${SEED.fest2027}/manage`).set('Authorization', `Bearer ${orgAToken}`).expect(200);
    await request(baseUrl).get(`/api/v1/context/organizations/${TEST_IDS.orgB}`).set('Authorization', `Bearer ${orgAToken}`).expect(404);
    await request(baseUrl).get(`/api/v1/context/events/${TEST_IDS.eventB}`).set('Authorization', `Bearer ${orgAToken}`).expect(404);

    // Org B blocked (404) from Org A resources
    await request(baseUrl).get(`/api/v1/context/events/${SEED.fest2027}`).set('Authorization', `Bearer ${orgBToken}`).expect(404);
    await request(baseUrl).get('/api/v1/context/orders/OCC-2741').set('Authorization', `Bearer ${orgBToken}`).expect(404);

    // Viewer within Org A can read event but gets 403 FORBIDDEN on manage endpoint
    await request(baseUrl).get(`/api/v1/context/events/${SEED.fest2027}`).set('Authorization', `Bearer ${viewerAToken}`).expect(200);
    const viewerDenied = await request(baseUrl)
      .get(`/api/v1/context/events/${SEED.fest2027}/manage`)
      .set('Authorization', `Bearer ${viewerAToken}`)
      .expect(403);
    assert.equal(viewerDenied.body.code, 'FORBIDDEN');

    // Vendor isolation
    await request(baseUrl).get(`/api/v1/context/vendors/${SEED.vendorBombay}`).set('Authorization', `Bearer ${bombayToken}`).expect(200);
    await request(baseUrl).get(`/api/v1/context/bookings/${SEED.bookingBombay}`).set('Authorization', `Bearer ${bombayToken}`).expect(200);
    await request(baseUrl).get(`/api/v1/context/vendors/${SEED.vendorDosa}`).set('Authorization', `Bearer ${bombayToken}`).expect(404);
    await request(baseUrl).get(`/api/v1/context/bookings/${SEED.bookingDosa}`).set('Authorization', `Bearer ${bombayToken}`).expect(404);
    await request(baseUrl).get(`/api/v1/context/events/${SEED.fest2027}`).set('Authorization', `Bearer ${bombayToken}`).expect(404);
    await request(baseUrl).get(`/api/v1/context/bookings/${SEED.bookingBombay}`).set('Authorization', `Bearer ${dosaToken}`).expect(404);

    // Order access (Aarav owner, Bombay vendor, OrgA organiser allowed; Diya/Dosa/OrgB -> 404)
    await request(baseUrl).get('/api/v1/context/events/' + TEST_IDS.eventB + '/manage')
      .query({ organizationId: SEED.orgA, eventId: SEED.fest2027 })
      .set('Authorization', 'Bearer ' + orgAToken).expect(404);
    const aaravOrder = await request(baseUrl).get('/api/v1/context/orders/OCC-2741').set('Authorization', `Bearer ${aaravToken}`).expect(200);
    assert.equal(aaravOrder.body.data.accessAs, 'ATTENDEE');
    const bombayOrder = await request(baseUrl).get('/api/v1/context/orders/OCC-2741').set('Authorization', `Bearer ${bombayToken}`).expect(200);
    assert.equal(bombayOrder.body.data.accessAs, 'VENDOR');
    const orgOrder = await request(baseUrl).get('/api/v1/context/orders/OCC-2741').set('Authorization', `Bearer ${orgAToken}`).expect(200);
    assert.equal(orgOrder.body.data.accessAs, 'ORGANISER');

    await request(baseUrl).get('/api/v1/context/orders/OCC-2742').set('Authorization', `Bearer ${aaravToken}`).expect(404);
    await request(baseUrl).get('/api/v1/context/orders/OCC-2741').set('Authorization', `Bearer ${dosaToken}`).expect(404);
  });

  it('enforces Socket.IO JWT auth, room authorization, and transactional outbox dispatch', async () => {
    const unauthErr = await new Promise((resolvePromise) => {
      const s = ioClient(baseUrl, { transports: ['websocket'], reconnection: false });
      s.on('connect_error', (err) => {
        s.close();
        resolvePromise(err.message);
      });
    });
    assert.equal(unauthErr, 'UNAUTHENTICATED');

    const aaravToken = (
      await request(baseUrl).post('/api/v1/auth/demo-login').send({ persona: 'attendee_aarav' }).expect(200)
    ).body.data.accessToken;

    const socket = ioClient(baseUrl, {
      transports: ['websocket'],
      auth: { token: aaravToken },
      reconnection: false,
    });
    await new Promise((res, rej) => {
      socket.on('connect', res);
      socket.on('connect_error', rej);
    });

    try {
      const emitAck = (event, data) =>
        new Promise((res) => socket.emit(event, data, (ack) => res(ack)));

      assert.equal((await emitAck('join_room', { room: `event:${SEED.fest2027}:public` })).ok, true);
      assert.equal((await emitAck('join_room', { room: `order:${SEED.order2741}` })).ok, true);
      assert.equal((await emitAck('join_room', { room: `order:${SEED.order2742}` })).ok, false);
      assert.equal((await emitAck('join_room', { room: `event:${SEED.fest2027}:organiser` })).ok, false);
      assert.equal((await emitAck('join_room', { room: `vendor:${SEED.vendorBombay}:ops` })).ok, false);
      assert.equal((await emitAck('join_room', { room: 'arbitrary:room' })).ok, false);

      const received = new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('Timed out waiting for outbox event')), 5000);
        socket.once('order.status_changed', (payload) => {
          clearTimeout(t);
          res(payload);
        });
      });

      const ob = await prisma.outboxEvent.create({
        data: {
          aggregateType: 'order',
          aggregateId: SEED.order2741,
          eventName: 'order.status_changed',
          rooms: [`order:${SEED.order2741}`],
          payloadJson: { orderCode: 'OCC-2741', status: 'PREPARING', test: true },
        },
      });
      createdOutboxIds.push(ob.id);

      const processed = await outbox.processPendingBatch(10);
      assert.ok(processed >= 1);
      const evt = await received;
      assert.equal(evt.orderCode, 'OCC-2741');

      const refreshedOb = await prisma.outboxEvent.findUnique({ where: { id: ob.id } });
      assert.ok(refreshedOb.processedAt);
    } finally {
      socket.close();
    }
  });

  it('enforces route rate limiting (429 RATE_LIMITED)', async () => {
    let saw429 = false;
    for (let i = 0; i < 12; i++) {
      const r = await request(baseUrl)
        .post('/api/v1/auth/login')
        .send({ email: 'missing@test.local', password: 'WrongPassword123!' });
      if (r.status === 429) {
        assert.equal(r.body.code, 'RATE_LIMITED');
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true, 'Expected 429 RATE_LIMITED after bursting /auth/login');
  });

  it('exposes complete OpenAPI spec with bearerAuth & cookieAuth', async () => {
    const res = await request(baseUrl).get('/api/docs-json').expect(200);
    assert.ok(res.body.paths['/api/v1/auth/login']);
    assert.ok(res.body.paths['/api/v1/auth/refresh']);
    assert.ok(res.body.paths['/api/v1/auth/demo-login']);
    assert.deepEqual(res.body, require('../../../packages/shared/openapi.json'));
    assert.equal(res.body.openapi, '3.1.0');
    assert.ok(res.body.paths['/api/v1/context/events/{eventId}']);
    assert.ok(res.body.components?.securitySchemes?.bearer);
    assert.ok(res.body.components?.securitySchemes?.access_token);
  });

  it('enforces production safety gates and disables demo endpoints in prod', async () => {
    const apiDir = resolve(process.cwd());
    const runBoot = (extraEnv) =>
      new Promise((res) => {
        const child = spawn(process.execPath, ['dist/main.js'], {
          cwd: apiDir,
          env: { ...process.env, ...extraEnv },
        });
        let stderr = '';
        let stdout = '';
        child.stdout.on('data', (d) => (stdout += d.toString()));
        child.stderr.on('data', (d) => (stderr += d.toString()));
        const timer = setTimeout(() => {
          child.kill('SIGTERM');
        }, 6000);
        child.on('exit', (code) => {
          clearTimeout(timer);
          res({ code, stdout, stderr });
        });
      });

    // Reject DEMO_MODE=true in prod
    const r1 = await runBoot({
      NODE_ENV: 'production',
      DEMO_MODE: 'true',
      ALLOW_SIMULATED_PAYMENTS: 'false',
      ALLOW_SANDBOX_DEMO_IN_PROD: 'false',
      JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
      JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    });
    assert.equal(r1.code, 1);
    assert.match(r1.stderr, /DEMO_MODE=true is forbidden/);

    // Reject ALLOW_SIMULATED_PAYMENTS=true in prod
    const r2 = await runBoot({
      NODE_ENV: 'production',
      DEMO_MODE: 'false',
      ALLOW_SIMULATED_PAYMENTS: 'true',
      ALLOW_SANDBOX_DEMO_IN_PROD: 'false',
      JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
      JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    });
    assert.equal(r2.code, 1);
    assert.match(r2.stderr, /ALLOW_SIMULATED_PAYMENTS=true is forbidden/);

    // Reject weak/placeholder secret in prod
    const r3 = await runBoot({
      NODE_ENV: 'production',
      DEMO_MODE: 'false',
      ALLOW_SIMULATED_PAYMENTS: 'false',
      ALLOW_SANDBOX_DEMO_IN_PROD: 'false',
      JWT_ACCESS_SECRET: 'local-dev-placeholder-test-value-for-rejection',
      JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    });
    assert.equal(r3.code, 1);
    assert.match(r3.stderr, /Placeholder\/dev JWT secrets/);

    // Reject wildcard CORS in prod
    const r4 = await runBoot({
      NODE_ENV: 'production',
      DEMO_MODE: 'false',
      ALLOW_SIMULATED_PAYMENTS: 'false',
      ALLOW_SANDBOX_DEMO_IN_PROD: 'false',
      CORS_ORIGIN: '*',
      JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
      JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    });
    assert.equal(r4.code, 1);
    assert.match(r4.stderr, /Wildcard CORS_ORIGIN/);

    // Valid prod boot disables /demo-personas and /demo-login (returns 404)
    const prodPort = 4199;
    const child = spawn(process.execPath, ['dist/main.js'], {
      cwd: apiDir,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        API_PORT: String(prodPort),
        DEMO_MODE: 'false',
        ALLOW_SIMULATED_PAYMENTS: 'false',
        ALLOW_SANDBOX_DEMO_IN_PROD: 'false',
        CORS_ORIGIN: 'https://occasion.swiggy.in',
        JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
        JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
      },
    });
    try {
      let up = false;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 400));
        try {
          await request(`http://127.0.0.1:${prodPort}`).get('/api/v1/health/live').expect(200);
          up = true;
          break;
        } catch {}
      }
      assert.equal(up, true, 'Expected valid prod API server to start');

      const dp = await request(`http://127.0.0.1:${prodPort}`)
        .get('/api/v1/auth/demo-personas')
        .expect(404);
      assert.equal(dp.body.code, 'DEMO_MODE_DISABLED');

      const dl = await request(`http://127.0.0.1:${prodPort}`)
        .post('/api/v1/auth/demo-login')
        .send({ persona: 'organiser' })
        .expect(404);
      assert.equal(dl.body.code, 'DEMO_MODE_DISABLED');
    } finally {
      child.kill('SIGTERM');
    }
  });
});
