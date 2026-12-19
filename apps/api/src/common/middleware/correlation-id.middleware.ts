import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { RequestWithContext } from '../types/auth.types';

const SAFE_CORRELATION_ID = /^[A-Za-z0-9._-]{1,64}$/;

export function correlationIdMiddleware(
  req: RequestWithContext,
  res: Response,
  next: NextFunction,
): void {
  const incoming = req.header('x-correlation-id');
  const id =
    incoming && SAFE_CORRELATION_ID.test(incoming) ? incoming : `req_${randomUUID()}`;
  req.correlationId = id;
  res.setHeader('x-correlation-id', id);
  next();
}
