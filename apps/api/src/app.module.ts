import { OrdersModule } from './modules/orders/orders.module';
import { MarketplaceModule } from './modules/marketplace/marketplace.module';
import { ScopeGuard } from './modules/auth/scope.guard';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { getEnv } from './config/env';
import { OutboxModule } from './infrastructure/outbox/outbox.module';
import { PrismaModule } from './infrastructure/prisma/prisma.module';
import { RealtimeModule } from './infrastructure/realtime/realtime.module';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './modules/auth/jwt-auth.guard';
import { HealthController } from './modules/health/health.controller';

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      useFactory: () => {
        const env = getEnv();
        return [{ name: 'default', ttl: env.RATE_LIMIT_TTL_MS, limit: env.RATE_LIMIT_MAX }];
      },
    }),
    PrismaModule,
    AuthModule,
    RealtimeModule,
    OutboxModule,
    MarketplaceModule,
    OrdersModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ScopeGuard,
    },
  ],
})
export class AppModule {}
