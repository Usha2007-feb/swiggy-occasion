import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { DomainException } from '../domain.exception';
import type { RequestWithContext } from '../types/auth.types';

function codeToTypeSlug(code: string): string {
  return code.toLowerCase().replace(/_/g, '-');
}

function statusToDefaultCode(status: number): string {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'VALIDATION_ERROR';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHENTICATED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'RESOURCE_NOT_FOUND';
    case HttpStatus.CONFLICT:
      return 'CONFLICT';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMITED';
    default:
      return status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR';
  }
}

/**
 * Global RFC 9457 Problem Details exception filter (PLAN.md §8.1, §11).
 * Never leaks stack traces, SQL text, or internal error internals to clients.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<RequestWithContext>();
    const correlationId = req.correlationId ?? 'unknown';

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let title = 'Internal server error';
    let detail = 'An unexpected error occurred.';
    let errors: string[] | undefined;

    if (exception instanceof DomainException) {
      status = exception.getStatus();
      code = exception.code;
      title = exception.title;
      detail = exception.detail;
      errors = exception.errors;
    } else if (exception instanceof ThrottlerException) {
      status = HttpStatus.TOO_MANY_REQUESTS;
      code = 'RATE_LIMITED';
      title = 'Too many requests';
      detail = 'Rate limit exceeded. Please try again shortly.';
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        code = statusToDefaultCode(status);
        title = code.replace(/_/g, ' ');
        detail = body;
      } else if (body && typeof body === 'object') {
        const record = body as Record<string, unknown>;
        code = typeof record.code === 'string' ? record.code : statusToDefaultCode(status);
        title =
          typeof record.title === 'string'
            ? record.title
            : typeof record.error === 'string'
              ? record.error
              : code.replace(/_/g, ' ');
        if (Array.isArray(record.message)) {
          errors = record.message.map(String);
          detail = 'Request validation failed.';
          code = 'VALIDATION_ERROR';
          title = 'Validation failed';
        } else if (typeof record.detail === 'string') {
          detail = record.detail;
        } else if (typeof record.message === 'string') {
          detail = record.message;
        }
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        code = 'CONFLICT';
        title = 'Resource conflict';
        detail = 'A record with this unique value already exists.';
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        code = 'RESOURCE_NOT_FOUND';
        title = 'Resource not found';
        detail = 'The requested resource was not found.';
      } else if (exception.code === 'P2023') {
        status = HttpStatus.BAD_REQUEST;
        code = 'VALIDATION_ERROR';
        title = 'Invalid identifier';
        detail = 'Malformed identifier format.';
      } else if (exception.code === 'P2003') {
        status = HttpStatus.CONFLICT;
        code = 'CONFLICT';
        title = 'Reference conflict';
        detail = 'Operation conflicts with an existing related record.';
      }
    } else {
      this.logger.error(
        JSON.stringify({
          correlationId,
          method: req.method,
          path: req.url,
          error: exception instanceof Error ? exception.message : 'Unknown error',
        }),
      );
    }

    res.status(status).json({
      type: `https://occasion.swiggy.in/errors/${codeToTypeSlug(code)}`,
      title,
      status,
      code,
      detail,
      correlationId,
      ...(errors ? { errors } : {}),
    });
  }
}
