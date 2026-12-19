import type { OrganizationRole, PlatformRole, VendorRole } from '@prisma/client';
import type { Request } from 'express';

export interface OrgMembershipContext {
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  role: OrganizationRole;
}

export interface VendorMembershipContext {
  vendorId: string;
  vendorSlug: string;
  vendorName: string;
  role: VendorRole;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  platformRole: PlatformRole;
  isDemo: boolean;
  organizations: OrgMembershipContext[];
  vendors: VendorMembershipContext[];
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  platformRole: PlatformRole;
  isDemo: boolean;
  type: 'access';
  iss?: string;
  aud?: string;
  iat?: number;
  exp?: number;
}

export interface RequestWithContext extends Request {
  correlationId?: string;
  user?: AuthenticatedUser;
}

export const ACCESS_TOKEN_COOKIE = 'access_token';
export const REFRESH_TOKEN_COOKIE = 'refresh_token';
