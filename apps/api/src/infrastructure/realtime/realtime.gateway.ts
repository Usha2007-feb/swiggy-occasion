import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import {
  ACCESS_TOKEN_COOKIE,
  type AuthenticatedUser,
} from '../../common/types/auth.types';
import { getEnv } from '../../config/env';
import { AuthService } from '../../modules/auth/auth.service';
import { TenantScopeService } from '../../modules/auth/tenant-scope.service';

interface AuthedSocket extends Socket {
  data: {
    user?: AuthenticatedUser;
  };
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

/**
 * Push-only Socket.IO gateway (PLAN.md §8.3).
 * - Handshake enforces JWT verification (Bearer, auth.token, or HttpOnly cookie).
 * - Clients cannot join arbitrary private rooms; every join_room is DB-authorized.
 * - Never mutates business state directly.
 */
function trustedOrigin(origin: string | undefined): boolean {
  return origin === undefined || getEnv().CORS_ORIGIN.split(',')
    .some(value => value.trim().replace(/\/+$/, '') === origin);
}

@WebSocketGateway({
  // Browser WebSocket upgrades do not enforce HTTP CORS response headers.
  allowRequest: (req, done) => done(null, trustedOrigin(req.headers.origin)),
  cors: {
    origin: (origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) => {
      cb(null, trustedOrigin(origin));
    },
    credentials: true,
  },
})
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly authService: AuthService,
    private readonly tenantScope: TenantScopeService,
  ) {}

  afterInit(server: Server): void {
    server.use(async (socket: AuthedSocket, next) => {
      try {
        const authToken =
          typeof socket.handshake.auth?.token === 'string'
            ? socket.handshake.auth.token
            : undefined;
        const header = socket.handshake.headers.authorization;
        const bearerToken =
          typeof header === 'string' && header.toLowerCase().startsWith('bearer ')
            ? header.slice(7).trim()
            : undefined;
        const cookieToken = parseCookieValue(
          socket.handshake.headers.cookie,
          ACCESS_TOKEN_COOKIE,
        );

        const rawToken = authToken ?? bearerToken ?? cookieToken;
        if (!rawToken) {
          next(new Error('UNAUTHENTICATED'));
          return;
        }

        const user = await this.authService.verifyAccessToken(rawToken);
        socket.data.user = user;
        next();
      } catch {
        next(new Error('UNAUTHENTICATED'));
      }
    });
  }

  handleConnection(socket: AuthedSocket): void {
    if (!socket.data.user) {
      socket.disconnect(true);
    }
  }

  @SubscribeMessage('join_room')
  async handleJoinRoom(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: { room?: unknown },
  ) {
    const user = socket.data.user;
    if (!user) {
      socket.disconnect(true);
      return { ok: false, code: 'UNAUTHENTICATED' };
    }

    const room = typeof payload?.room === 'string' ? payload.room.trim() : '';
    const allowed = await this.tenantScope.canJoinRoom(user, room);
    if (!allowed) {
      return { ok: false, code: 'FORBIDDEN', room };
    }

    await socket.join(room);
    return { ok: true, room };
  }

  @SubscribeMessage('leave_room')
  async handleLeaveRoom(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: { room?: unknown },
  ) {
    const room = typeof payload?.room === 'string' ? payload.room.trim() : '';
    if (room) {
      await socket.leave(room);
    }
    return { ok: true, room };
  }

  emitToRooms(rooms: readonly string[], eventName: string, payload: unknown): void {
    if (!this.server || rooms.length === 0) return;
    let target = this.server.to(rooms[0] as string);
    for (let i = 1; i < rooms.length; i++) {
      target = target.to(rooms[i] as string);
    }
    target.emit(eventName, payload);
    this.logger.debug(`Emitted ${eventName} to rooms=[${rooms.join(', ')}]`);
  }
}
