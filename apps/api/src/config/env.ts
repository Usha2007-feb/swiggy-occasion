import { z } from 'zod';

const booleanFromEnv = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const INSECURE_SECRET_MARKERS = ['change-me', 'local-dev', 'placeholder', 'secret-placeholder'];

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().url().startsWith('postgres'),
  WEB_ORIGIN: z.string().url().regex(/^https?:\/\//).optional(),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().min(300).max(2_592_000).default(604_800),
  JWT_ISSUER: z.string().min(3).default('swiggy-occasion-api'),
  JWT_AUDIENCE: z.string().min(3).default('swiggy-occasion-web'),
  RATE_LIMIT_TTL_MS: z.coerce.number().int().min(1000).default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(10_000).default(120),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(0).max(60_000).default(2000),
  DEMO_MODE: booleanFromEnv,
  ALLOW_SIMULATED_PAYMENTS: booleanFromEnv,
  ALLOW_SANDBOX_DEMO_IN_PROD: booleanFromEnv,
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function loadAndValidateEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse({ ...raw, API_PORT: raw.PORT ?? raw.API_PORT });
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }

  const env = parsed.data;

  // Enforce distinct secrets across access and refresh tokens.
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct values.');
  }

  // Hard production safety gate (Decision #7):
  // Prevent demo auth, simulated payments, and weak/placeholder secrets in production.
  if (env.NODE_ENV === 'production') {
    if (!env.ALLOW_SANDBOX_DEMO_IN_PROD) {
      if (env.DEMO_MODE) {
        throw new Error(
          'REFUSING TO START: DEMO_MODE=true is forbidden when NODE_ENV=production. ' +
            'Set DEMO_MODE=false (or explicitly set ALLOW_SANDBOX_DEMO_IN_PROD=true for an isolated sandbox).',
        );
      }
      if (env.ALLOW_SIMULATED_PAYMENTS) {
        throw new Error(
          'REFUSING TO START: ALLOW_SIMULATED_PAYMENTS=true is forbidden when NODE_ENV=production. ' +
            'Set ALLOW_SIMULATED_PAYMENTS=false (or explicitly set ALLOW_SANDBOX_DEMO_IN_PROD=true for an isolated sandbox).',
        );
      }
    }

    if (env.JWT_ACCESS_SECRET.length < 32 || env.JWT_REFRESH_SECRET.length < 32) {
      throw new Error(
        'REFUSING TO START: JWT secrets must be at least 32 characters in NODE_ENV=production.',
      );
    }

    const lowered = `${env.JWT_ACCESS_SECRET} ${env.JWT_REFRESH_SECRET}`.toLowerCase();
    if (INSECURE_SECRET_MARKERS.some((marker) => lowered.includes(marker))) {
      throw new Error(
        'REFUSING TO START: Placeholder/dev JWT secrets are forbidden in NODE_ENV=production.',
      );
    }

    if (env.CORS_ORIGIN.split(',').some((o) => o.trim() === '*')) {
      throw new Error('REFUSING TO START: Wildcard CORS_ORIGIN is forbidden in NODE_ENV=production.');
    }
    const origins = env.CORS_ORIGIN.split(',').map(o => o.trim());
    for (const origin of [...origins, ...(env.WEB_ORIGIN ? [env.WEB_ORIGIN] : [])]) {
      const url = URL.parse(origin);
      const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (!url || url.origin !== origin || !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
        throw new Error('Use exact HTTPS origins without paths or trailing slashes for CORS_ORIGIN and WEB_ORIGIN.');
      }
    }
  }

  cachedEnv = env;
  return env;
}

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    return loadAndValidateEnv();
  }
  return cachedEnv;
}
