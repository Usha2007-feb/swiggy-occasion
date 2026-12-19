import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { ProblemDetailsFilter } from './common/filters/problem-details.filter';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';
import { correlationIdMiddleware } from './common/middleware/correlation-id.middleware';
import { csrfOriginMiddleware } from './common/middleware/csrf.middleware';
import { loadAndValidateEnv } from './config/env';

import { createApiDocument } from './openapi';

async function bootstrap() {
  // Validate env and enforce production demo/simulated-payment safety gate before boot.
  const env = loadAndValidateEnv();

  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api/v1');
  app.use(correlationIdMiddleware);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Correlation-Id', 'X-Requested-With'],
    exposedHeaders: ['X-Correlation-Id', 'Idempotency-Replayed'],
  });
  app.use(csrfOriginMiddleware);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  app.enableShutdownHooks();

  const document = createApiDocument(app);
  SwaggerModule.setup('api/docs', app, document);

  await app.listen(env.API_PORT);
  console.log(
    `[api] listening on http://localhost:${env.API_PORT}/api/v1 (docs: /api/docs, demoMode=${env.DEMO_MODE})`,
  );
}

bootstrap().catch((err) => {
  console.error('[api] failed to start:', err instanceof Error ? err.message : err);
  process.exit(1);
});
