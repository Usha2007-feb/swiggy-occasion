import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser, Public } from '../../common/decorators/auth.decorators';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  type AuthenticatedUser,
} from '../../common/types/auth.types';
import { getEnv } from '../../config/env';
import { DemoLoginDto, LoginDto, RefreshDto } from './auth.dto';
import { AuthService, type IssuedSession } from './auth.service';

type RequestWithCookies = Request & { cookies?: Record<string, string> };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private setSessionCookies(res: Response, session: IssuedSession): void {
    const isProd = getEnv().NODE_ENV === 'production';
    res.cookie(ACCESS_TOKEN_COOKIE, session.accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
      maxAge: session.expiresInSeconds * 1000,
    });
    res.cookie(REFRESH_TOKEN_COOKIE, session.refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/api/v1/auth',
      expires: session.refreshExpiresAt,
    });
  }

  private clearSessionCookies(res: Response): void {
    const isProd = getEnv().NODE_ENV === 'production';
    res.clearCookie(ACCESS_TOKEN_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/',
    });
    res.clearCookie(REFRESH_TOKEN_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd,
      path: '/api/v1/auth',
    });
  }

  private toResponse(session: IssuedSession) {
    return {
      user: session.user,
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      demoMode: session.demoMode,
    };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate with email and password (argon2id)' })
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const session = await this.authService.login(dto.email, dto.password);
    this.setSessionCookies(res, session);
    return this.toResponse(session);
  }

  @Public()
  @Get('demo-personas')
  @ApiOperation({ summary: 'List seeded demo personas (DEMO_MODE=true only; 404 when disabled)' })
  listDemoPersonas() {
    return this.authService.listDemoPersonas();
  }

  @Public()
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post('demo-login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in as a seeded demo persona (DEMO_MODE=true only; 404 when disabled)' })
  async demoLogin(@Body() dto: DemoLoginDto, @Res({ passthrough: true }) res: Response) {
    const session = await this.authService.demoLogin(dto.persona);
    this.setSessionCookies(res, session);
    return this.toResponse(session);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate refresh token and issue a fresh access token' })
  async refresh(
    @Req() req: RequestWithCookies,
    @Body() dto: RefreshDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rawToken = req.cookies?.[REFRESH_TOKEN_COOKIE] ?? dto?.refreshToken;
    const session = await this.authService.rotateRefreshToken(rawToken);
    this.setSessionCookies(res, session);
    return this.toResponse(session);
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke current refresh token and clear auth cookies' })
  async logout(@Req() req: RequestWithCookies, @Res({ passthrough: true }) res: Response) {
    const rawToken = req.cookies?.[REFRESH_TOKEN_COOKIE];
    await this.authService.logout(rawToken);
    this.clearSessionCookies(res);
    return { loggedOut: true };
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get authenticated user profile and tenant memberships' })
  me(@CurrentUser() user: AuthenticatedUser) {
    return user;
  }
}
