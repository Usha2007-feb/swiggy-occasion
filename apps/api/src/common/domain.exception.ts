import { HttpException, HttpStatus } from '@nestjs/common';

export interface DomainExceptionPayload {
  status: HttpStatus;
  code: string;
  title: string;
  detail: string;
  errors?: string[];
}

export class DomainException extends HttpException {
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly errors?: string[];

  constructor(payload: DomainExceptionPayload) {
    super(
      {
        code: payload.code,
        title: payload.title,
        detail: payload.detail,
        ...(payload.errors ? { errors: payload.errors } : {}),
      },
      payload.status,
    );
    this.code = payload.code;
    this.title = payload.title;
    this.detail = payload.detail;
    this.errors = payload.errors;
  }

  static unauthenticated(detail = 'Authentication required.'): DomainException {
    return new DomainException({
      status: HttpStatus.UNAUTHORIZED,
      code: 'UNAUTHENTICATED',
      title: 'Authentication required',
      detail,
    });
  }

  static invalidCredentials(): DomainException {
    return new DomainException({
      status: HttpStatus.UNAUTHORIZED,
      code: 'INVALID_CREDENTIALS',
      title: 'Invalid credentials',
      detail: 'Email or password is incorrect.',
    });
  }

  static invalidRefreshToken(detail = 'Refresh token is invalid, expired, or revoked.'): DomainException {
    return new DomainException({
      status: HttpStatus.UNAUTHORIZED,
      code: 'INVALID_REFRESH_TOKEN',
      title: 'Invalid refresh token',
      detail,
    });
  }

  static forbidden(detail = 'You do not have permission to perform this action.'): DomainException {
    return new DomainException({
      status: HttpStatus.FORBIDDEN,
      code: 'FORBIDDEN',
      title: 'Forbidden',
      detail,
    });
  }

  static notFound(detail = 'The requested resource was not found.'): DomainException {
    return new DomainException({
      status: HttpStatus.NOT_FOUND,
      code: 'RESOURCE_NOT_FOUND',
      title: 'Resource not found',
      detail,
    });
  }

  static demoDisabled(): DomainException {
    return new DomainException({
      status: HttpStatus.NOT_FOUND,
      code: 'DEMO_MODE_DISABLED',
      title: 'Not found',
      detail: 'Demo endpoints are disabled in this environment.',
    });
  }
}
