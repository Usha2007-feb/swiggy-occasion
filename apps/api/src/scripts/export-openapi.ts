import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { createApiDocument } from '../openapi';
import { AppModule } from '../app.module';
import { loadAndValidateEnv } from '../config/env';

async function exportOpenApi() {
  process.env.OUTBOX_POLL_INTERVAL_MS = '0';
  loadAndValidateEnv();

  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');

  const document = createApiDocument(app);
  const outPath = resolve(__dirname, '../../../../packages/shared/openapi.json');
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

  await app.close();
  console.log(`[openapi] exported ${Object.keys(document.paths).length} paths to ${outPath}`);
}

exportOpenApi().catch((err) => {
  console.error('[openapi] export failed:', err);
  process.exit(1);
});
