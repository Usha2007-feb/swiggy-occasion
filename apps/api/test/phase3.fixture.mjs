import 'dotenv/config';
import { randomUUID } from 'node:crypto';
if (!new URL(process.env.DATABASE_URL).pathname.endsWith('_test')) throw Error('Dedicated test database required');
process.env.OUTBOX_POLL_INTERVAL_MS = '0';
process.env.DEMO_MODE = 'true';
process.env.ALLOW_SIMULATED_PAYMENTS = 'true';

export async function fixture(db, stockRemaining = 3, maxCapacity = 30) {
  const source = await db.vendorBooking.findFirstOrThrow({
    where: { vendor: { members: { some: { user: { email: 'bombay.vendor@demo.occasion.local' } } } }, status: 'CONFIRMED' },
    include: { event: true, vendor: { include: { menuItems: true } } },
  });
  const startDate = new Date(Date.now() + 86400000);
  const event = await db.event.create({ data: {
    organizationId: source.event.organizationId, slug: randomUUID(), name: 'Checkout test', venueName: 'Hall',
    pickupZone: 'Gate', startDate, endDate: startDate, expectedDailyAttendance: 100, status: 'LIVE', isDemo: true,
  } });
  const booking = await db.vendorBooking.create({ data: {
    vendorId: source.vendorId, eventId: event.id, status: 'CONFIRMED', stallCode: 'T1',
    pickupWindows: { create: { eventId: event.id, serviceDate: startDate, startsAt: startDate,
      endsAt: new Date(+startDate + 900000), maxCapacity } },
    eventMenuItems: { create: { menuItemId: source.vendor.menuItems[0].id, eventPricePaise: 12500, stockRemaining } },
  }, include: { eventMenuItems: true, pickupWindows: true } });
  return { eventId: event.id, vendorBookingId: booking.id, pickupWindowId: booking.pickupWindows[0].id,
    paymentMethod: 'SIMULATED_UPI', items: [{ eventMenuItemId: booking.eventMenuItems[0].id, quantity: 1 }] };
}
