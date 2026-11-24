import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import * as Sentry from '@sentry/node';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { redactUrl } from '../logging/logger.config.js';
import { getRequestId } from '../http/request-id.js';
import { buildErrorBody } from './error-response.js';

const STATUS_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  406: 'NOT_ACCEPTABLE',
  408: 'REQUEST_TIMEOUT',
  409: 'CONFLICT',
  410: 'GONE',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_ERROR',
  501: 'NOT_IMPLEMENTED',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT',
};

function codeForStatus(status: number): string {
  return STATUS_CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'ERROR');
}

interface Normalized {
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

/**
 * Throw `new HttpException({ code: 'MY_CODE', message: '...', details }, status)`
 * to control the code/details; plain Nest exceptions get a code derived from status.
 */
export function normalizeException(exception: unknown): Normalized {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const response = exception.getResponse();
    if (typeof response === 'string') {
      return { status, code: codeForStatus(status), message: response };
    }
    const body = response as Record<string, unknown>;
    const rawMessage = body.message;
    let message = exception.message;
    let details: unknown = body.details;
    if (Array.isArray(rawMessage)) {
      // class-validator style: array of messages.
      message = 'Validation failed';
      details ??= rawMessage;
    } else if (typeof rawMessage === 'string') {
      message = rawMessage;
    }
    const code = typeof body.code === 'string' ? body.code : codeForStatus(status);
    return { status, code, message, details };
  }
  if (exception instanceof ZodError) {
    return {
      status: HttpStatus.BAD_REQUEST,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: exception.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  // Body-parser and similar libraries throw plain errors carrying a status.
  const maybe = exception as { status?: unknown; statusCode?: unknown; type?: unknown } | null;
  const libStatus =
    typeof maybe?.status === 'number'
      ? maybe.status
      : typeof maybe?.statusCode === 'number'
        ? maybe.statusCode
        : undefined;
  if (libStatus !== undefined && libStatus >= 400 && libStatus < 500) {
    return {
      status: libStatus,
      code: codeForStatus(libStatus),
      message: libStatus === 413 ? 'Request body too large' : 'Bad request',
    };
  }
  return {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    code: 'INTERNAL_ERROR',
    message: 'Internal server error',
  };
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = getRequestId(req);

    const { status, code, message, details } = normalizeException(exception);

    if (status >= 500) {
      this.logger.error(
        { err: exception, requestId, method: req.method, url: redactUrl(req.originalUrl) },
        'Unhandled exception',
      );
      Sentry.captureException(exception, { tags: { requestId } });
    }

    if (res.headersSent) return;
    res.status(status).json(buildErrorBody(code, message, requestId, details));
  }
}
