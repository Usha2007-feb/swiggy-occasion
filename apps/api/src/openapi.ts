import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import type { SchemaObject as Schema } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
const str = { type: 'string' };
const bool = { type: 'boolean' };
const integer = { type: 'integer' };
const array = (items: Schema) => ({ type: 'array', items });
const object = (properties: Record<string, Schema>) => ({
  type: 'object', properties, required: Object.keys(properties),
});
const user = object({
  id: str, email: str, fullName: str, platformRole: str, isDemo: bool,
  organizations: array(object({ organizationId: str, organizationSlug: str, organizationName: str, role: str })),
  vendors: array(object({ vendorId: str, vendorSlug: str, vendorName: str, role: str })),
});
const session = object({ user, accessToken: str, expiresInSeconds: integer, demoMode: bool });
const problem = object({ type: str, title: str, status: integer, code: str, detail: str, correlationId: str });

const nullable = (schema: Schema): Schema => ({ anyOf: [schema, { type: 'null' }] });
const eventFields = {
  id: str, slug: str, name: str, venueName: str, pickupZone: str, startDate: str, endDate: str,
  dailyOpenTime: str, dailyCloseTime: str, timezone: str, slotIntervalMinutes: integer,
  attendeePlatformFeePaise: integer, status: str, isDemo: bool,
};
const terms = { requirementsText: nullable(str), expectedDailyAttendance: integer, vendorCommissionBps: integer };
const eventRecord = object({
  ...eventFields, ...terms, organizationId: str, publishedAt: nullable(str), targetVendorCount: integer,
});
const vendorFields = {
  id: str, displayName: str, slug: str, cuisines: array(str), description: nullable(str), ratingAvg: str,
  ratingCount: integer, isPureVeg: bool, capacityPerHour: integer, avgPrepMin: integer,
  avgPriceMinPaise: integer, avgPriceMaxPaise: integer, fssaiVerified: bool, isDemo: bool,
};
const profile = object({ ...vendorFields, fssaiNumber: nullable(str), payoutAccountLabel: nullable(str) });
const bookingFields = {
  id: str, vendorId: str, eventId: str, status: str, stallCode: nullable(str), collectionPoint: nullable(str),
  requestNote: nullable(str), slotCapacityOverride: nullable(integer), version: integer, isDemo: bool,
  respondedAt: nullable(str), confirmedAt: nullable(str),
};
const booking = object(bookingFields);
const invitations = array(object({ ...bookingFields, event: object({ ...eventFields, ...terms }) }));
const stall = {
  id: str, eventId: str, stallCode: nullable(str), collectionPoint: nullable(str), vendor: object(vendorFields),
};
const item = {
  id: str, vendorBookingId: str, menuItemId: str, eventPricePaise: integer, isAvailable: bool,
  stockRemaining: nullable(integer), soldCount: integer, version: integer,
};
const dish = {
  id: str, name: str, category: str, description: nullable(str), isVeg: bool, isBestseller: bool, imageUrl: nullable(str),
};
const marketplace = {
  organiserEvents: array(object(eventFields)),
  createEvent: eventRecord, editEvent: eventRecord, getEvent: eventRecord, archiveEvent: eventRecord,
  publishEvent: eventRecord, eventQr: object({ slug: str, url: str, qrDataUrl: str }),
  discover: array(object({ ...vendorFields, bookings: array(booking) })),
  requestBooking: booking, confirmBooking: booking, cancelBooking: booking, respondBooking: booking,
  vendorProfile: profile, editProfile: profile, vendorBookings: invitations, bookingRequests: invitations,
  menuStock: array(object({ ...item, menuItem: object({ ...dish, basePricePaise: integer, isActive: bool }) })),
  editItem: object(item), directory: array(object(eventFields)),
  publicEvent: object({ ...eventFields, bookings: array(object(stall)) }),
  catalog: array(object({ ...item, menuItem: object(dish), vendorBooking: object(stall) })),
  stallMenu: object({ ...stall, eventMenuItems: array(object({ ...item, menuItem: object(dish) })) }),
  pickupWindows: array(object({
    id: str, eventId: str, vendorBookingId: str, serviceDate: str, startsAt: str, endsAt: str,
    maxCapacity: integer, reservedCount: integer, status: str,
  })),
};

const orderState = { id: str, status: str, paymentStatus: str, version: integer };
const receipt = {
  ...orderState, eventId: str, orderCode: str, subtotalPaise: integer, attendeeFeePaise: integer,
  totalPaise: integer, isDemo: bool,
};
const orderSummary = {
  event: object({ slug: str, timezone: str }),
  ...receipt, vendorBookingId: str, pickupWindowId: str, stallCodeSnapshot: str, placedAt: str,
  acceptedAt: nullable(str), preparingAt: nullable(str), readyAt: nullable(str),
  completedAt: nullable(str), cancelledAt: nullable(str),
  items: array(object({ eventMenuItemId: str, itemNameSnapshot: str, isVegSnapshot: bool,
    unitPricePaiseSnapshot: integer, quantity: integer, lineTotalPaise: integer })),
  pickupWindow: object({ startsAt: str, endsAt: str }),
  vendorBooking: object({ collectionPoint: nullable(str), vendor: object({ displayName: str }) }),
};
const tracking = {
  ...orderSummary,
  statusHistory: array(object({ fromStatus: nullable(str), toStatus: str, createdAt: str })),
};
const orders = {
  createOrder: object(receipt),
  simulatedPayment: object({ orderId: str, provider: str, status: str, amountPaise: integer, isSimulated: bool }),
  myOrders: array(object(orderSummary)), activeOrder: nullable(object(orderSummary)),
  trackOrder: { ...object({ ...tracking, pickupPin: str }), required: Object.keys(tracking) },
  cancelOrder: object(orderState), demoAdvance: object(orderState), transitionOrder: object(orderState),
  overridePin: object(orderState),
  orderQueue: array(object({ ...orderSummary, customerNameSnapshot: str, pinLockedAt: nullable(str) })),
  settlement: object({ label: str, orderCount: integer, grossSalesPaise: integer,
    commissionPaise: integer, netSettlementPaise: integer }),
  itemPerformance: array(object({ eventMenuItemId: str, name: str, quantity: integer, grossSalesPaise: integer })),
  activity: array(object({ id: str, eventId: str, vendorBookingId: nullable(str), orderId: nullable(str),
    type: str, title: str, subtitle: nullable(str), isDemo: bool, createdAt: str })),
  dashboard: object({ peakWindow: nullable(object({ startsAt: str, endsAt: str })), peakOrders: integer,
    lineup: array(object({ bookingId: str, orders: integer, salesPaise: integer })), orderCount: integer, confirmedStalls: integer, activeCount: integer, grossSalesPaise: integer,
    totalPaidPaise: integer, attendeeFeesPaise: integer, peakWindowId: nullable(str) }),
};

const responses: Record<string, Schema> = {
  ...marketplace,
  ...orders,
  live: object({ status: str, service: str, demoMode: bool, simulatedPayments: bool, timestamp: str }),
  ready: object({ status: str, database: str, timestamp: str }),
  login: session,
  demoLogin: session,
  listDemoPersonas: array(object({ key: str, label: str, roleSummary: str, email: str })),
  refresh: session,
  logout: object({ loggedOut: bool }),
  me: user,
  orgContext: object({ organizationId: str, slug: str, name: str, role: str }),
  eventContext: object({ eventId: str, organizationId: str, slug: str, name: str, status: str, role: str }),
  eventManageContext: object({ eventId: str, organizationId: str, role: str, canManage: bool }),
  vendorContext: object({ vendorId: str, slug: str, displayName: str, role: str }),
  bookingContext: object({
    bookingId: str, eventId: str, vendorId: str, status: str,
    stallCode: { anyOf: [str, { type: 'null' }] },
    role: str,
  }),
  orderContext: object({
    orderId: str, orderCode: str, eventId: str, vendorBookingId: str, status: str, accessAs: str,
  }),
};

export function createApiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Swiggy Occasion API')
    .setVersion('0.2.0')
    .setOpenAPIVersion('3.1.0')
    .addBearerAuth()
    .addCookieAuth('access_token', { type: 'apiKey' }, 'access_token')
    .addCookieAuth('refresh_token', { type: 'apiKey' }, 'refreshCookie')
    .build();
  const doc = SwaggerModule.createDocument(app, config);
  const editItem = doc.components?.schemas?.EditItem;
  if (editItem && 'properties' in editItem && editItem.properties) {
    editItem.properties.stockRemaining = nullable({ type: 'integer', minimum: 0 });
  }
  for (const path of Object.values(doc.paths)) {
    for (const operation of [path.get, path.post, path.patch, path.delete]) {
      if (!operation) continue;
      const method = operation.operationId?.split('_').pop() ?? '';
      const data = responses[method];
      if (!data) throw new Error('Missing response schema for ' + operation.operationId);
      if (operation.security?.length) operation.security.push({ access_token: [] });
      if (method === 'cancelOrder' && operation.requestBody && 'content' in operation.requestBody) {
        operation.requestBody.required = false;
      }
      if (method === 'refresh' || method === 'logout') {
        operation.security = [{ refreshCookie: [] }, {}];
        if (operation.requestBody && 'content' in operation.requestBody) operation.requestBody.required = false;
      }
      operation.responses = {
        [operation.responses[201] ? 201 : 200]: { description: 'Success', content: { 'application/json': { schema: object({ data }) } } },
        default: { description: 'Problem Details', content: { 'application/json': { schema: problem } } },
      };
      const created = operation.responses[201];
      if (method === 'createOrder' && created && 'description' in created) {
        created.headers = { 'Idempotency-Replayed': { schema: { type: 'boolean' } } };
      }
    }
  }
  return doc;
}
