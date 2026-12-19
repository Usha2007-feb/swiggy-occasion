import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export const DEMO_PERSONA_LIST = [
  'organiser',
  'vendor_bombay',
  'vendor_dosa',
  'attendee_aarav',
  'attendee_diya',
  'attendee_kabir',
] as const;

export type DemoPersonaKey = (typeof DEMO_PERSONA_LIST)[number];

export class LoginDto {
  @ApiProperty({ format: 'email', maxLength: 254, example: 'user@example.com' })
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;
}

export class DemoLoginDto {
  @ApiProperty({ enum: DEMO_PERSONA_LIST, example: 'organiser' })
  @IsIn(DEMO_PERSONA_LIST)
  persona: DemoPersonaKey;
}

export class RefreshDto {
  @ApiProperty({
    required: false,
    minLength: 20,
    maxLength: 512,
    description: 'Optional fallback for non-cookie API clients; browsers use HttpOnly refresh_token cookie.',
  })
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(512)
  refreshToken?: string;
}
