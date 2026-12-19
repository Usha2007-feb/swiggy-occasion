/**
 * Bounded retry helper for PostgreSQL transient concurrency errors (Decision #6).
 * Retries ONLY deadlock_detected (40P01) and serialization_failure (40001).
 * Never retries domain conflicts (e.g., 409 PICKUP_WINDOW_FULL, ITEM_OUT_OF_STOCK).
 */
const RETRYABLE_PG_CODES = new Set(['40P01', '40001']);

function extractPgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const record = err as { code?: unknown; meta?: { code?: unknown }; cause?: unknown };
  if (typeof record.code === 'string') {
    // Prisma surfaces raw DB conflict errors as P2034 (write conflict / deadlock).
    if (record.code === 'P2034') return '40001';
    if (RETRYABLE_PG_CODES.has(record.code)) return record.code;
  }
  if (record.meta && typeof record.meta.code === 'string') {
    return record.meta.code;
  }
  if (record.cause) {
    return extractPgErrorCode(record.cause);
  }
  return undefined;
}

export interface TxRetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
}

export async function withTxRetry<T>(
  operation: () => Promise<T>,
  options: TxRetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 25;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const pgCode = extractPgErrorCode(err);
      const canRetry = pgCode !== undefined && RETRYABLE_PG_CODES.has(pgCode);

      if (!canRetry || attempt === maxAttempts) {
        throw err;
      }

      // Exponential backoff with jitter (e.g. ~25ms, ~100ms, ~250ms capped).
      const expDelay = baseDelayMs * Math.pow(2, attempt - 1);
      const jitter = Math.floor(Math.random() * baseDelayMs);
      await new Promise((resolve) => setTimeout(resolve, expDelay + jitter));
    }
  }

  throw lastError;
}
