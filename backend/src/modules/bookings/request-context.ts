import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { getRequestId } from '../../common/http/request-id.js';
import type { RequestContext } from './bookings.service.js';

/** The request id and the Idempotency-Key header (already validated by the idempotency interceptor). */
export const RequestCtx = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestContext => {
    const req = ctx.switchToHttp().getRequest<Request>();
    const header = req.headers['idempotency-key'];
    const key = Array.isArray(header) ? header[0] : header;
    return { requestId: getRequestId(req), idempotencyKey: key || undefined };
  },
);
