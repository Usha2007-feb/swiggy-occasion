import { fixture } from './phase3.fixture.mjs';
import { PrismaClient } from '@prisma/client';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { reserve, release } from '../dist/modules/orders/inventory.js';
const db = new PrismaClient();
after(() => db.$disconnect());
for (const [stock, capacity, attempts, winners, code] of [
  [3, 30, 20, 3, 'ITEM_OUT_OF_STOCK'], [null, 1, 15, 1, 'PICKUP_WINDOW_FULL'],
]) {
  test('atomic race and release: ' + code, async () => {
    const cart = await fixture(db, stock, capacity);
    const results = await Promise.allSettled(Array.from({ length: attempts }, () => db.$transaction(tx => reserve(tx, cart))));
    const failures = results.filter(result => result.status === 'rejected');
    for (const failure of failures) assert.equal(failure.reason.code, code, String(failure.reason));
    assert.equal(failures.length, attempts - winners);
    const window = () => db.pickupWindow.findUniqueOrThrow({ where: { id: cart.pickupWindowId } });
    assert.equal((await window()).reservedCount, winners);
    for (let i = 0; i < winners; i++) await db.$transaction(tx => release(tx, cart));
    assert.equal((await window()).reservedCount, 0);
    assert.equal((await window()).status, 'OPEN');
    const item = await db.eventMenuItem.findFirstOrThrow({ where: { vendorBookingId: cart.vendorBookingId } });
    assert.equal(item.stockRemaining, stock);
    assert.equal(item.soldCount, 0);
    assert.equal(item.isAvailable, true);
  });
}
