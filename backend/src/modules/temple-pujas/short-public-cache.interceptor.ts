import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Response } from 'express';
import { tap, type Observable } from 'rxjs';

/** Seat counts change by the minute: slots are cacheable at the CDN, but only briefly (the booking itself is always checked). */
export const SLOTS_CACHE_CONTROL = 'public, s-maxage=30, stale-while-revalidate=60';

@Injectable()
export class ShortPublicCacheInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const res = context.switchToHttp().getResponse<Response>();
    return next.handle().pipe(tap(() => res.setHeader('Cache-Control', SLOTS_CACHE_CONTROL)));
  }
}
