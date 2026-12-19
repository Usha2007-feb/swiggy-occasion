import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { Page } from '../marketplace/marketplace.dto';

const optional = () => ValidateIf((_, value) => value !== undefined);
export class Version {
  @ApiProperty({ type: 'integer', minimum: 1 }) @IsInt() @Min(1) expectedVersion: number;
}
export class Cancel {
  @ApiPropertyOptional({ type: 'integer', minimum: 1 }) @optional() @IsInt() @Min(1) expectedVersion?: number;
  @ApiPropertyOptional() @optional() @IsString() @MaxLength(500) reason?: string;
}
export class Advance extends Version {
  @ApiPropertyOptional({ pattern: '^[0-9]{4}$' }) @optional() @Matches(/^[0-9]{4}$/) pickupPin?: string;
}
export class Override extends Version {
  @ApiProperty() @Matches(/\S/) @MaxLength(500) pinOverrideReason: string;
}
const states = ['ACCEPTED','PREPARING','READY_FOR_PICKUP','COMPLETED','CANCELLED'] as const;
export class Transition extends Advance {
  @ApiProperty({ enum: states }) @IsIn(states) toStatus: typeof states[number];
  @ApiPropertyOptional() @optional() @Matches(/\S/) @MaxLength(500) pinOverrideReason?: string;
  @ApiPropertyOptional() @optional() @IsString() @MaxLength(500) reason?: string;
}
export class Queue extends Page {
  @ApiPropertyOptional({ enum: ['active','ready','completed'] })
  @IsIn(['active','ready','completed']) tab: 'active' | 'ready' | 'completed' = 'active';
}
export class Mine extends Page {
  @ApiPropertyOptional() @optional() @IsUUID() eventId?: string;
}
export class Receipt {
  @ApiProperty() @IsUUID() orderId: string;
}
