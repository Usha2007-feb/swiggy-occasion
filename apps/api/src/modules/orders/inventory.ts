import { Prisma } from '@prisma/client';
import { Checkout, priceCart, problem } from './cart';

type Tx = Prisma.TransactionClient;
type Reservation = Pick<Checkout, 'eventId' | 'vendorBookingId' | 'pickupWindowId' | 'items'>;

async function lockStall(tx: Tx, cart: Reservation) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM vendor_bookings WHERE id = ${cart.vendorBookingId}::uuid
      AND event_id = ${cart.eventId}::uuid FOR SHARE`;
  if (!rows.length) throw problem('STALL_CLOSED', 'Stall does not belong to this event.');
}

export async function reserve(tx: Tx, cart: Checkout) {
  await lockStall(tx, cart);
  const booking = await tx.vendorBooking.findUniqueOrThrow({
    where: { id: cart.vendorBookingId }, include: { event: true },
  });
  if (booking.status !== 'CONFIRMED' || !booking.stallCode || !['LIVE','PUBLISHED'].includes(booking.event.status)) {
    throw problem('STALL_CLOSED', 'Stall is closed.');
  }
  const reserved = await tx.$executeRaw`
    UPDATE pickup_windows SET reserved_count = reserved_count + 1, updated_at = now(),
      status = CASE WHEN reserved_count + 1 = max_capacity THEN 'FULL' ELSE status END
    WHERE id = ${cart.pickupWindowId}::uuid AND vendor_booking_id = ${booking.id}::uuid
      AND event_id = ${cart.eventId}::uuid AND status = 'OPEN'
      AND ends_at > clock_timestamp() AND reserved_count < max_capacity`;
  if (!reserved) throw problem('PICKUP_WINDOW_FULL', 'Pickup window is full or closed.');

  const ids = cart.items.map(line => line.eventMenuItemId).sort();
  await tx.$queryRaw`SELECT id FROM event_menu_items WHERE vendor_booking_id = ${booking.id}::uuid
    AND id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE`;
  const rows = await tx.eventMenuItem.findMany({
    where: { vendorBookingId: booking.id, id: { in: ids } }, include: { menuItem: true },
  });
  const quote = priceCart(cart, booking.event, rows);
  for (const { eventMenuItemId, quantity } of quote.items) {
    const changed = await tx.$executeRaw`
      UPDATE event_menu_items SET stock_remaining = stock_remaining - ${quantity}::int,
        sold_count = sold_count + ${quantity}::int, version = version + 1, updated_at = now(),
        auto_sold_out = coalesce(stock_remaining = ${quantity}::int, false),
        is_available = stock_remaining IS DISTINCT FROM ${quantity}::int
      WHERE id = ${eventMenuItemId}::uuid AND vendor_booking_id = ${booking.id}::uuid
        AND is_available AND (stock_remaining IS NULL OR stock_remaining >= ${quantity}::int)`;
    if (!changed) throw problem('ITEM_OUT_OF_STOCK', eventMenuItemId);
  }
  return { quote, stallCode: booking.stallCode, vendorId: booking.vendorId };
}

export async function release(tx: Tx, order: Reservation) {
  await lockStall(tx, order);
  const changed = await tx.$executeRaw`
    UPDATE pickup_windows SET reserved_count = reserved_count - 1, updated_at = now(),
      status = CASE WHEN status = 'FULL' AND starts_at > clock_timestamp() THEN 'OPEN' ELSE status END
    WHERE id = ${order.pickupWindowId}::uuid AND vendor_booking_id = ${order.vendorBookingId}::uuid
      AND event_id = ${order.eventId}::uuid AND reserved_count > 0`;
  if (!changed) throw problem('RESERVATION_CONFLICT', 'Window reservation missing.');
  const sorted = [...order.items].sort((a, b) => a.eventMenuItemId.localeCompare(b.eventMenuItemId));
  for (const { eventMenuItemId, quantity } of sorted) {
    const restored = await tx.$executeRaw`
      UPDATE event_menu_items SET stock_remaining = stock_remaining + ${quantity}::int,
        sold_count = sold_count - ${quantity}::int, version = version + 1, updated_at = now(),
        is_available = is_available OR auto_sold_out, auto_sold_out = false
      WHERE id = ${eventMenuItemId}::uuid AND vendor_booking_id = ${order.vendorBookingId}::uuid
        AND sold_count >= ${quantity}::int`;
    if (!restored) throw problem('RESERVATION_CONFLICT', 'Stock reservation missing.');
  }
}
