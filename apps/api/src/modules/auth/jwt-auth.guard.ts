import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../common/decorators/auth.decorators';
import { DomainException } from '../../common/domain.exception';
import {
  ACCESS_TOKEN_COOKIE,
  type RequestWithContext,
} from '../../common/types/auth.types';
import { AuthService } from './auth.service';

/**
 * Global fail-closed JWT guard: every HTTP route requires a valid access token
 * unless explicitly decorated with @Public().
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<
      RequestWithContext & { cookies?: Record<string, string> }
    >();

    const authHeader = req.header('authorization');
    let token: string | undefined;

    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (req.cookies?.[ACCESS_TOKEN_COOKIE]) {
      token = req.cookies[ACCESS_TOKEN_COOKIE];
    }

    if (!token) {
      throw DomainException.unauthenticated('Missing access token.');
    }

    req.user = await this.authService.verifyAccessToken(token);
    return true;
  }
}
