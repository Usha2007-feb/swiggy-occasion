import type { NextFunction, Response } from 'express';
import { getEnv } from '../../config/env';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  type RequestWithContext,
} from '../types/auth.types';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function parseAllowedOrigins(): Set<string> {
  return new Set(
    getEnv()
      .CORS_ORIGIN.split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );
}

function originFromReferer(referer: string | undefined): string | undefined {
  if (!referer) return undefined;
  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
}

/**
 * CSRF protection for cookie-authenticated state-changing routes (PLAN.md §9).
 * Requests authenticated solely via Authorization Bearer header (no auth cookies)
 * are unaffected. Cookie-bearing mutations from a foreign Origin/Referer are rejected.
 */
export function csrfOriginMiddleware(
  req: RequestWithContext,
  res: Response,
  next: NextFunction,
): void {
  if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const cookies = (req as RequestWithContext & { cookies?: Record<string, string> }).cookies;
  const hasAuthCookie = Boolean(cookies?.[ACCESS_TOKEN_COOKIE] || cookies?.[REFRESH_TOKEN_COOKIE]);
  if (!hasAuthCookie) {
    next();
    return;
  }

  const allowedOrigins = parseAllowedOrigins();
  const originHeader = req.header('origin')?.trim().replace(/\/+$/, '');
  const refererOrigin = originFromReferer(req.header('referer'));
  const candidateOrigin = originHeader ?? refererOrigin;

  if (candidateOrigin && !allowedOrigins.has(candidateOrigin)) {
    res.status(403).json({
      type: 'https://occasion.swiggy.in/errors/csrf-rejected',
      title: 'Origin check failed',
      status: 403,
      code: 'CSRF_REJECTED',
      detail: 'Cross-site state-changing request rejected.',
      correlationId: req.correlationId ?? 'unknown',
    });
    return;
  }

  // If neither Origin nor Referer is present on a cookie-authenticated mutation,
  // require an explicit custom header (prevents simple HTML form CSRF posts).
  if (!candidateOrigin && !req.header('x-requested-with')) {
    res.status(403).json({
      type: 'https://occasion.swiggy.in/errors/csrf-rejected',
      title: 'Origin check failed',
      status: 403,
      code: 'CSRF_REJECTED',
      detail: 'Missing Origin or X-Requested-With header on cookie-authenticated mutation.',
      correlationId: req.correlationId ?? 'unknown',
    });
    return;
  }

  next();
}
