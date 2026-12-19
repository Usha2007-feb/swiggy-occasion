import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { DomainException } from '../../common/domain.exception';
import type { AccessTokenPayload, AuthenticatedUser } from '../../common/types/auth.types';
import { getEnv } from '../../config/env';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { DemoPersonaKey } from './auth.dto';

export interface DemoPersonaMeta {
  key: DemoPersonaKey;
  label: string;
  roleSummary: string;
  email: string;
}

export const DEMO_PERSONAS: readonly DemoPersonaMeta[] = [
  {
    key: 'organiser',
    label: 'Rohan Kulkarni',
    roleSummary: 'Organiser · Campus Cultural Council',
    email: 'rohan.organiser@demo.occasion.local',
  },
  {
    key: 'vendor_bombay',
    label: 'Vikram Desai',
    roleSummary: 'Vendor Owner · Bombay Frankie & Chai Co.',
    email: 'bombay.vendor@demo.occasion.local',
  },
  {
    key: 'vendor_dosa',
    label: 'Meera Iyer',
    roleSummary: 'Vendor Owner · Dosa Plaza Campus',
    email: 'dosa.vendor@demo.occasion.local',
  },
  {
    key: 'attendee_aarav',
    label: 'Aarav Mehta',
    roleSummary: 'Attendee · Order #OCC-2741',
    email: 'aarav.mehta@demo.occasion.local',
  },
  {
    key: 'attendee_diya',
    label: 'Diya Nair',
    roleSummary: 'Attendee · Order #OCC-2742',
    email: 'diya.nair@demo.occasion.local',
  },
  {
    key: 'attendee_kabir',
    label: 'Kabir Rao',
    roleSummary: 'Attendee · Order #OCC-2739',
    email: 'kabir.rao@demo.occasion.local',
  },
];

export interface IssuedSession {
  user: AuthenticatedUser;
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  refreshExpiresAt: Date;
  demoMode: boolean;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  hashOpaqueToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  async verifyPassword(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  private async loadAuthenticatedUser(userId: string): Promise<AuthenticatedUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        platformRole: true,
        isDemo: true,
        organizationMembers: {
          select: {
            role: true,
            organization: { select: { id: true, slug: true, name: true } },
          },
        },
        vendorMembers: {
          select: {
            role: true,
            vendor: { select: { id: true, slug: true, displayName: true } },
          },
        },
      },
    });

    if (!user) return null;

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      platformRole: user.platformRole,
      isDemo: user.isDemo,
      organizations: user.organizationMembers.map((m) => ({
        organizationId: m.organization.id,
        organizationSlug: m.organization.slug,
        organizationName: m.organization.name,
        role: m.role,
      })),
      vendors: user.vendorMembers.map((m) => ({
        vendorId: m.vendor.id,
        vendorSlug: m.vendor.slug,
        vendorName: m.vendor.displayName,
        role: m.role,
      })),
    };
  }

  private generateAccessToken(user: AuthenticatedUser): string {
    const env = getEnv();
    const payload: AccessTokenPayload = {
      sub: user.id,
      email: user.email,
      platformRole: user.platformRole,
      isDemo: user.isDemo,
      type: 'access',
    };
    return this.jwtService.sign(payload, {
      secret: env.JWT_ACCESS_SECRET,
      algorithm: 'HS256',
      expiresIn: env.JWT_ACCESS_TTL_SECONDS,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
  }

  private createOpaqueRefreshToken(): { raw: string; hash: string; expiresAt: Date } {
    const env = getEnv();
    const raw = randomBytes(48).toString('base64url');
    const hash = this.hashOpaqueToken(raw);
    const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_SECONDS * 1000);
    return { raw, hash, expiresAt };
  }

  private async issueSessionForUserId(userId: string): Promise<IssuedSession> {
    const env = getEnv();
    const user = await this.loadAuthenticatedUser(userId);
    if (!user) {
      throw DomainException.unauthenticated();
    }

    const accessToken = this.generateAccessToken(user);
    const refresh = this.createOpaqueRefreshToken();

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: refresh.hash,
        expiresAt: refresh.expiresAt,
      },
    });

    return {
      user,
      accessToken,
      refreshToken: refresh.raw,
      expiresInSeconds: env.JWT_ACCESS_TTL_SECONDS,
      refreshExpiresAt: refresh.expiresAt,
      demoMode: env.DEMO_MODE,
    };
  }

  async login(email: string, password: string): Promise<IssuedSession> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, passwordHash: true },
    });

    if (!user || !user.passwordHash) {
      throw DomainException.invalidCredentials();
    }

    const valid = await this.verifyPassword(user.passwordHash, password);
    if (!valid) {
      throw DomainException.invalidCredentials();
    }

    return this.issueSessionForUserId(user.id);
  }

  listDemoPersonas(): readonly DemoPersonaMeta[] {
    if (!getEnv().DEMO_MODE) {
      throw DomainException.demoDisabled();
    }
    return DEMO_PERSONAS;
  }

  async demoLogin(personaKey: DemoPersonaKey): Promise<IssuedSession> {
    if (!getEnv().DEMO_MODE) {
      throw DomainException.demoDisabled();
    }

    const persona = DEMO_PERSONAS.find((p) => p.key === personaKey);
    if (!persona) {
      throw DomainException.notFound('Demo persona not found.');
    }

    const user = await this.prisma.user.findUnique({
      where: { email: persona.email },
      select: { id: true, isDemo: true },
    });

    if (!user || !user.isDemo) {
      throw DomainException.notFound('Demo persona is not seeded in the database.');
    }

    return this.issueSessionForUserId(user.id);
  }

  /**
   * Rotating opaque refresh token flow with reuse detection:
   * If a revoked token is replayed, ALL active refresh tokens for that user are revoked.
   * Conditional updateMany prevents concurrent replay races.
   */
  async rotateRefreshToken(rawRefreshToken: string | undefined): Promise<IssuedSession> {
    if (!rawRefreshToken) {
      throw DomainException.invalidRefreshToken('Missing refresh token.');
    }

    const env = getEnv();
    const tokenHash = this.hashOpaqueToken(rawRefreshToken);

    const outcome = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.refreshToken.findUnique({
        where: { tokenHash },
      });

      if (!existing) {
        return { kind: 'invalid' as const };
      }

      if (existing.revokedAt !== null) {
        await tx.refreshToken.updateMany({
          where: { userId: existing.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return { kind: 'reused' as const, userId: existing.userId };
      }

      if (existing.expiresAt.getTime() <= Date.now()) {
        await tx.refreshToken.updateMany({
          where: { id: existing.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return { kind: 'expired' as const };
      }

      const revoked = await tx.refreshToken.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      if (revoked.count !== 1) {
        await tx.refreshToken.updateMany({
          where: { userId: existing.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return { kind: 'reused' as const, userId: existing.userId };
      }

      const nextRefresh = this.createOpaqueRefreshToken();
      await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          tokenHash: nextRefresh.hash,
          expiresAt: nextRefresh.expiresAt,
        },
      });

      return { kind: 'ok' as const, userId: existing.userId, nextRefresh };
    });

    if (outcome.kind === 'reused') {
      this.logger.warn(`Refresh token reuse detected for userId=${outcome.userId}; revoked all sessions.`);
      throw DomainException.invalidRefreshToken('Refresh token was already used. Please sign in again.');
    }
    if (outcome.kind !== 'ok') {
      throw DomainException.invalidRefreshToken();
    }

    const user = await this.loadAuthenticatedUser(outcome.userId);
    if (!user) {
      throw DomainException.invalidRefreshToken();
    }

    return {
      user,
      accessToken: this.generateAccessToken(user),
      refreshToken: outcome.nextRefresh.raw,
      expiresInSeconds: env.JWT_ACCESS_TTL_SECONDS,
      refreshExpiresAt: outcome.nextRefresh.expiresAt,
      demoMode: env.DEMO_MODE,
    };
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) return;
    const tokenHash = this.hashOpaqueToken(rawRefreshToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async verifyAccessToken(rawToken: string): Promise<AuthenticatedUser> {
    const env = getEnv();
    let payload: AccessTokenPayload;
    try {
      payload = this.jwtService.verify<AccessTokenPayload>(rawToken, {
        secret: env.JWT_ACCESS_SECRET,
        algorithms: ['HS256'],
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
      });
    } catch {
      throw DomainException.unauthenticated('Access token is invalid or expired.');
    }

    if (payload.type !== 'access' || !payload.sub) {
      throw DomainException.unauthenticated('Access token has invalid claims.');
    }

    const user = await this.loadAuthenticatedUser(payload.sub);
    if (!user) {
      throw DomainException.unauthenticated('Account no longer exists.');
    }

    // Disallow demo user sessions if DEMO_MODE was turned off after issuance.
    if (user.isDemo && !env.DEMO_MODE) {
      throw DomainException.unauthenticated('Demo sessions are disabled in this environment.');
    }

    return user;
  }
}
