import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Checkout, priceCart } from '../dist/modules/orders/cart.js';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const line = { eventMenuItemId: randomUUID(), quantity: 2 };
const body = { eventId: randomUUID(), vendorBookingId: randomUUID(), pickupWindowId: randomUUID(),
  items: [line], paymentMethod: 'SIMULATED_UPI' };
const validate = input => pipe.transform(input, { type: 'body', metatype: Checkout });

test('rejects malformed, duplicated and oversized lines and supplied prices', async () => {
  for (const items of [[], [null], [[line]], [line, line], [{ ...line, quantity: 11 }], [{ ...line, quantity: 0 }],
    [{ ...line, quantity: 1.5 }], [{ ...line, price: 1 }], Array.from({ length: 21 }, () => ({ ...line, eventMenuItemId: randomUUID() }))]) {
    await assert.rejects(validate({ ...body, items }));
  }
  await assert.rejects(validate({ ...body, totalPaise: 1 }));
});

test('computes paise and snapshots from stall prices and rejects foreign items and overflow', async () => {
  const cart = await validate(body);
  const row = { id: line.eventMenuItemId, vendorBookingId: body.vendorBookingId, menuItem: { name: 'Tea', isVeg: true },
    isAvailable: true, stockRemaining: null, eventPricePaise: 1005 };
  const event = { attendeePlatformFeePaise: 1500, vendorCommissionBps: 500 };
  const result = priceCart(cart, event, [row]);
  assert.equal(result.totalPaise, 3510);
  assert.equal(result.commissionPaise, 101);
  assert.equal(result.netVendorPaise, 1909);
  assert.equal(result.items[0].itemNameSnapshot, 'Tea');
  assert.throws(() => priceCart(cart, event, [{ ...row, vendorBookingId: randomUUID() }]));
  assert.throws(() => priceCart(cart, event, [{ ...row, eventPricePaise: 2147483647 }]));
});
