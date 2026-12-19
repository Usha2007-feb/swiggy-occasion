import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsString,
  IsTimeZone, IsUUID, Matches, Max, MaxLength, Min, ValidateIf,
} from 'class-validator';

const optional = () => ValidateIf((_, value) => value !== undefined);
const numberField = (min = 1, max = 2147483647) =>
  applyDecorators(IsInt(), Min(min), Max(max));
const text = () => applyDecorators(IsString(), Matches(/\S/), MaxLength(200));
const time = () => Matches(/^([01]\d|2[0-3]):[0-5]\d$/);
const date = () => applyDecorators(IsDateString({ strict: true }), Matches(/^\d{4}-\d\d-\d\d$/));

export class CreateEvent {
  @ApiProperty() @IsUUID() organizationId: string;
  @ApiProperty() @text() name: string;
  @ApiPropertyOptional() @optional() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) @MaxLength(100) slug?: string;
  @ApiProperty() @text() venueName: string;
  @ApiProperty() @text() pickupZone: string;
  @ApiProperty({ format: 'date' }) @date() startDate: string;
  @ApiProperty({ format: 'date' }) @date() endDate: string;
  @ApiPropertyOptional() @optional() @time() dailyOpenTime?: string;
  @ApiPropertyOptional() @optional() @time() dailyCloseTime?: string;
  @ApiPropertyOptional() @optional() @IsTimeZone() timezone?: string;
  @ApiProperty() @numberField() expectedDailyAttendance: number;
  @ApiPropertyOptional({ enum: [15, 20, 30] }) @optional() @IsIn([15, 20, 30]) slotIntervalMinutes?: number;
  @ApiPropertyOptional() @optional() @numberField(0) attendeePlatformFeePaise?: number;
  @ApiPropertyOptional() @optional() @numberField(0, 10000) vendorCommissionBps?: number;
  @ApiPropertyOptional() @optional() @MaxLength(4000) requirementsText?: string;
  @ApiPropertyOptional() @optional() @numberField() targetVendorCount?: number;
}
export class EditEvent extends PartialType(OmitType(CreateEvent, ['organizationId'] as const), { skipNullProperties: false }) {}

export class Invite {
  @ApiProperty() @IsUUID() vendorId: string;
  @ApiPropertyOptional() @optional() @MaxLength(2000) requestNote?: string;
}
const decisions = ['ACCEPTED', 'DECLINED', 'CANCELLED'] as const;
export class Respond {
  @ApiProperty({ enum: decisions }) @IsIn(decisions) status: typeof decisions[number];
}
export class Confirm {
  @ApiProperty() @Matches(/^[a-zA-Z0-9-]{1,24}$/) stallCode: string;
  @ApiProperty() @text() collectionPoint: string;
  @ApiPropertyOptional() @optional() @numberField() slotCapacityOverride?: number;
}
export class EditProfile {
  @ApiPropertyOptional() @optional() @text() displayName?: string;
  @ApiPropertyOptional() @optional() @MaxLength(2000) description?: string;
  @ApiPropertyOptional() @optional() @IsArray() @ArrayNotEmpty() @ArrayMaxSize(50)
  @Matches(/\S/, { each: true }) @MaxLength(80, { each: true }) cuisines?: string[];
  @ApiPropertyOptional() @optional() @IsBoolean() isPureVeg?: boolean;
  @ApiPropertyOptional() @optional() @numberField() capacityPerHour?: number;
  @ApiPropertyOptional() @optional() @numberField() avgPrepMin?: number;
  @ApiPropertyOptional() @optional() @numberField() avgPriceMinPaise?: number;
  @ApiPropertyOptional() @optional() @numberField() avgPriceMaxPaise?: number;
}
export class EditItem {
  @ApiProperty() @numberField() expectedVersion: number;
  @ApiPropertyOptional() @optional() @numberField() eventPricePaise?: number;
  @ApiPropertyOptional() @optional() @IsBoolean() isAvailable?: boolean;
  @ApiPropertyOptional({ type: Number }) @ValidateIf((_, v) => v != null) @numberField(0) stockRemaining?: number | null;
}
export class Page {
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 50, default: 50 }) @Type(() => Number) @numberField(1, 50) limit = 50;
  @ApiPropertyOptional({ type: 'integer', minimum: 0, default: 0 }) @Type(() => Number) @numberField(0) offset = 0;
}
export class Search extends Page {
  @ApiPropertyOptional() @optional() @MaxLength(100) q?: string;
  @ApiPropertyOptional({ enum: ['true','false'] }) @optional() @IsIn(['true','false']) vegOnly?: string;
}
export class Discovery extends Search {
  @ApiPropertyOptional() @optional() @Type(() => Number) @numberField() minCapacity?: number;
}
export class Catalog extends Search {
  @ApiPropertyOptional() @optional() @Type(() => Number) @numberField() maxPrepMin?: number;
  @ApiPropertyOptional() @optional() @text() category?: string;
}
export class Windows extends Page {
  @ApiPropertyOptional() @optional() @date() date?: string;
}

export class VendorPage extends Page {
  @optional() @IsUUID() vendorId?: string;
}
