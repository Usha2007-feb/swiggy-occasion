import { BadRequestException } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, Equals, IsArray, IsInt, IsObject, IsUUID, Max, Min, ValidateNested } from 'class-validator';
import type { Event, EventMenuItem, MenuItem } from '@prisma/client';
import { DomainException } from '../../common/domain.exception';

const lowercase = Transform(({ value }) => typeof value === 'string' ? value.toLowerCase() : value);

export class CartLine {
  @ApiProperty({ format: 'uuid' }) @lowercase @IsUUID() eventMenuItemId: string;
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 10 }) @IsInt() @Min(1) @Max(10) quantity: number;
}

export class Checkout {
  @ApiProperty({ format: 'uuid' }) @lowercase @IsUUID() eventId: string;
  @ApiProperty({ format: 'uuid' }) @lowercase @IsUUID() vendorBookingId: string;
  @ApiProperty({ format: 'uuid' }) @lowercase @IsUUID() pickupWindowId: string;
  @ApiProperty({ enum: ['SIMULATED_UPI'] }) @Equals('SIMULATED_UPI') paymentMethod: 'SIMULATED_UPI';
  @ApiProperty({ type: [CartLine], minItems: 1, maxItems: 20 })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ArrayUnique(line => line?.eventMenuItemId)
  @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => CartLine)
  items: CartLine[];
}

export function problem(code: string, detail: string, status = 409) {
  return new DomainException({ code, detail, status, title: code.replaceAll('_', ' ') });
}

export function priceCart(cart: Checkout, event: Event, rows: (EventMenuItem & { menuItem: MenuItem })[]) {
  const items = cart.items.map(({ eventMenuItemId, quantity }) => {
    const row = rows.find(r => r.id === eventMenuItemId && r.vendorBookingId === cart.vendorBookingId);
    if (!row || !row.isAvailable || (row.stockRemaining !== null && row.stockRemaining < quantity)) {
      throw problem('ITEM_OUT_OF_STOCK', (row?.menuItem.name ?? 'Item') + ' unavailable: ' + eventMenuItemId);
    }
    return {
      eventMenuItemId, quantity, itemNameSnapshot: row.menuItem.name, isVegSnapshot: row.menuItem.isVeg,
      unitPricePaiseSnapshot: row.eventPricePaise, lineTotalPaise: row.eventPricePaise * quantity,
    };
  });
  const subtotalPaise = items.reduce((sum, item) => sum + item.lineTotalPaise, 0);
  const attendeeFeePaise = event.attendeePlatformFeePaise;
  const totalPaise = subtotalPaise + attendeeFeePaise;
  if (totalPaise > 2147483647) throw new BadRequestException('Cart exceeds supported total.');
  const commissionPaise = Math.round(subtotalPaise * event.vendorCommissionBps / 10000);
  return { items, subtotalPaise, attendeeFeePaise, totalPaise, commissionPaise, netVendorPaise: subtotalPaise - commissionPaise };
}
