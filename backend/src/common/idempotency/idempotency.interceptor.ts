import {
  type CallHandler,
  ConflictException,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  type NestInterceptor,
  Optional,
  ServiceUnavailableException,
  BadRequestException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { from, mergeMap, type Observable, of, catchError, throwError } from 'rxjs';
import { IDEMPOTENT_METADATA, type IdempotentOptions } from './idempotent.decorator.js';
import { hashRequest, type IdempotencyStore } from './idempotency.store.js';

export const IDEMPOTENCY_STORE = Symbol('IDEMPOTENCY_STORE');
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
export const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed';

const VALID_KEY = /^[A-Za-z0-9_.:-]{1,255}$/;

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);
  private warnedNoStore = false;

  constructor(
    private readonly reflector: Reflector,
    @Optional() @Inject(IDEMPOTENCY_STORE) private readonly store: IdempotencyStore | null,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') return next.handle();
    const options = this.reflector.getAllAndOverride<IdempotentOptions | undefined>(
      IDEMPOTENT_METADATA,
      [context.getHandler(), context.getClass()],
    );
    if (!options) return next.handle();

    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();

    const header = req.headers[IDEMPOTENCY_KEY_HEADER];
    const key = Array.isArray(header) ? header[0] : header;
    if (key === undefined || key === '') {
      if (options.required) {
        throw new BadRequestException({
          code: 'IDEMPOTENCY_KEY_REQUIRED',
          message: 'The Idempotency-Key header is required for this endpoint',
        });
      }
      return next.handle();
    }
    if (!VALID_KEY.test(key)) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_INVALID',
        message: 'Idempotency-Key must be 1-255 characters of A-Z a-z 0-9 _ - . :',
      });
    }

    const store = this.store;
    if (!store) {
      // Only possible in APP_ENV=dev without Redis; staging/prod require REDIS_URL.
      if (!this.warnedNoStore) {
        this.warnedNoStore = true;
        this.logger.warn('Idempotency disabled: no Redis configured');
      }
      return next.handle();
    }

    const scope = (req as Request & { user?: { id?: string } }).user?.id ?? 'anon';
    const hash = hashRequest(req.method, req.originalUrl, req.body);

    let begin;
    try {
      begin = await store.begin(scope, key, hash);
    } catch (err) {
      this.logger.error({ err }, 'Idempotency store unavailable');
      // Fail closed: running a payment twice is worse than a 503.
      throw new ServiceUnavailableException({
        code: 'IDEMPOTENCY_UNAVAILABLE',
        message: 'Idempotency store unavailable, please retry',
      });
    }

    switch (begin.outcome) {
      case 'replay':
        res.status(begin.response.status);
        res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
        return of(begin.response.body);
      case 'in_flight':
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_IN_FLIGHT',
          message: 'A request with this Idempotency-Key is still being processed',
        });
      case 'mismatch':
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'This Idempotency-Key was already used with a different request',
        });
      case 'acquired':
        break;
    }

    return next.handle().pipe(
      mergeMap((body: unknown) =>
        from(
          store
            .complete(scope, key, hash, { status: res.statusCode, body })
            .catch((err: unknown) => {
              this.logger.error({ err }, 'Failed to store idempotent response');
            }),
        ).pipe(mergeMap(() => of(body))),
      ),
      catchError((err: unknown) =>
        from(
          store.release(scope, key).catch((releaseErr: unknown) => {
            this.logger.error({ err: releaseErr }, 'Failed to release idempotency key');
          }),
        ).pipe(mergeMap(() => throwError(() => err))),
      ),
    );
  }
}
