import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/auth.decorators';
import { getEnv } from '../../config/env';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness probe' })
  live() {
    const env = getEnv();
    return {
      status: 'ok',
      service: 'swiggy-occasion-api',
      demoMode: env.DEMO_MODE,
      simulatedPayments: env.ALLOW_SIMULATED_PAYMENTS,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe including PostgreSQL connectivity' })
  async ready() {
    try {
      await this.prisma.ping();
      return {
        status: 'ready',
        database: 'connected',
        timestamp: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException({
        code: 'DATABASE_UNAVAILABLE',
        message: 'PostgreSQL connectivity check failed',
      });
    }
  }
}
