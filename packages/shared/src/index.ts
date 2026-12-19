import createClient, { type ClientOptions } from 'openapi-fetch';
import type { paths } from './api.generated.js';

export type { paths, components } from './api.generated.js';
export function createApiClient(options: ClientOptions = {}) {
  return createClient<paths>({ credentials: 'include', ...options });
}

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const BOOKING_STATUSES = [
  'REQUESTED',
  'ACCEPTED',
  'CONFIRMED',
  'DECLINED',
  'CANCELLED',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PAYMENT_STATUSES = [
  'PENDING',
  'SIMULATED_PAID',
  'FAILED',
  'REFUNDED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const ALLOWED_SLOT_INTERVALS = [15, 20, 30] as const;
export type SlotIntervalMinutes = (typeof ALLOWED_SLOT_INTERVALS)[number];

export const MAX_PIN_ATTEMPTS = 5;

export const PLATFORM_ROLES = ['USER', 'PLATFORM_ADMIN'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const ORGANIZATION_ROLES = ['OWNER', 'ORGANISER', 'VIEWER'] as const;
export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

export const VENDOR_ROLES = ['OWNER', 'MANAGER', 'STAFF'] as const;
export type VendorRole = (typeof VENDOR_ROLES)[number];

export const DEMO_PERSONA_KEYS = [
  'organiser',
  'vendor_bombay',
  'vendor_dosa',
  'attendee_aarav',
  'attendee_diya',
  'attendee_kabir',
] as const;
export type DemoPersonaKey = (typeof DEMO_PERSONA_KEYS)[number];

export const REALTIME_EVENTS = {
  ORDER_CREATED: 'order.created',
  ORDER_STATUS_CHANGED: 'order.status_changed',
  MENU_ITEM_AVAILABILITY_CHANGED: 'menu_item.availability_changed',
  PICKUP_WINDOW_UPDATED: 'pickup_window.updated',
  BOOKING_STATUS_CHANGED: 'booking.status_changed',
  EVENT_ACTIVITY_APPENDED: 'event.activity_appended',
} as const;
export type RealtimeEventName = (typeof REALTIME_EVENTS)[keyof typeof REALTIME_EVENTS];

export const DOMAIN_ERROR_CODES = {
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  INVALID_REFRESH_TOKEN: 'INVALID_REFRESH_TOKEN',
  FORBIDDEN: 'FORBIDDEN',
  RESOURCE_NOT_FOUND: 'RESOURCE_NOT_FOUND',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  RATE_LIMITED: 'RATE_LIMITED',
  CSRF_REJECTED: 'CSRF_REJECTED',
  CONFLICT: 'CONFLICT',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  PICKUP_WINDOW_FULL: 'PICKUP_WINDOW_FULL',
  PICKUP_WINDOW_CLOSED: 'PICKUP_WINDOW_CLOSED',
  ITEM_OUT_OF_STOCK: 'ITEM_OUT_OF_STOCK',
  ORDER_STATE_CONFLICT: 'ORDER_STATE_CONFLICT',
  BOOKING_STATE_CONFLICT: 'BOOKING_STATE_CONFLICT',
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
  REQUEST_IN_PROGRESS: 'REQUEST_IN_PROGRESS',
  PIN_INVALID: 'PIN_INVALID',
  PIN_LOCKED: 'PIN_LOCKED',
  PIN_OVERRIDE_REASON_REQUIRED: 'PIN_OVERRIDE_REASON_REQUIRED',
  DEMO_MODE_DISABLED: 'DEMO_MODE_DISABLED',
} as const;
export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[keyof typeof DOMAIN_ERROR_CODES];

export interface ApiResponse<T, M = Record<string, unknown>> {
  data: T;
  meta?: M;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  correlationId: string;
  errors?: string[];
}

export interface OrgMembershipDto {
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  role: OrganizationRole;
}

export interface VendorMembershipDto {
  vendorId: string;
  vendorSlug: string;
  vendorName: string;
  role: VendorRole;
}

export interface AuthUserDto {
  id: string;
  email: string;
  fullName: string;
  platformRole: PlatformRole;
  isDemo: boolean;
  organizations: OrgMembershipDto[];
  vendors: VendorMembershipDto[];
}

export interface AuthSessionDto {
  user: AuthUserDto;
  accessToken: string;
  expiresInSeconds: number;
  demoMode: boolean;
}

export interface DemoPersonaDto {
  key: DemoPersonaKey;
  label: string;
  roleSummary: string;
  email: string;
}

export function formatINRFromPaise(paise: number | bigint): string {
  const rupees = Number(paise) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
  }).format(rupees);
}

export function calculateCommissionPaise(
  subtotalPaise: number,
  commissionBps: number,
): number {
  if (!Number.isInteger(subtotalPaise) || subtotalPaise < 0) {
    throw new RangeError('subtotalPaise must be a non-negative integer');
  }
  if (!Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > 10000) {
    throw new RangeError('commissionBps must be an integer between 0 and 10000');
  }
  return Math.round((subtotalPaise * commissionBps) / 10000);
}
