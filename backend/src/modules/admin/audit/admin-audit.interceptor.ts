import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { mergeMap, type Observable } from 'rxjs';
import { getRequestId } from '../../../common/http/request-id.js';
import {
  AUDIT_REPOSITORY,
  type AuditRepository,
} from '../../users/repositories/audit.repository.js';
import { redactPii } from '../pii-mask.js';
import type { AuditableRequest } from './audit-context.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Guarantees one admin_audit_log row for EVERY successful non-GET request on the controllers it is
 * attached to. Two ways a row gets written, never both:
 *
 * 1. Transactional (preferred, used by role grant/revoke): the repository commits the change and
 *    its audit row in ONE database transaction, and the handler calls `audit.markCommitted()`. The
 *    interceptor then writes nothing. If that audit insert fails, the whole change rolls back and
 *    the request fails; a change is never applied without its audit row.
 * 2. Safety net (this class): for a mutation that did not commit its own row, the row is written
 *    here before the response is sent, from `@Audit().record(...)` or a generic row (method +
 *    route) if the handler forgot. This path is NOT atomic with the mutation: if the insert fails
 *    the request answers 500 AUDIT_WRITE_FAILED (and is reported to Sentry) even though the change
 *    was applied. Admin mutations are idempotent so a retry is safe. New admin mutations should
 *    use path 1.
 */
@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AdminAuditInterceptor.name);

  constructor(@Inject(AUDIT_REPOSITORY) private readonly audit: AuditRepository) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<AuditableRequest>();
    if (READ_METHODS.has(req.method)) return next.handle();

    return next.handle().pipe(
      mergeMap(async (body: unknown) => {
        if (req.auditCommitted) return body;
        const record = req.auditRecord;
        const route = (req.route as { path?: string } | undefined)?.path ?? req.path;
        try {
          await this.audit.insert({
            actorUserId: req.user?.id ?? null,
            action: record?.action ?? `${req.method} ${route}`,
            targetType: record?.targetType ?? 'unknown',
            targetId: record?.targetId ?? null,
            before: record?.before === undefined ? null : redactPii(record.before),
            after: record?.after === undefined ? null : redactPii(record.after),
            requestId: getRequestId(req),
            ip: req.ip ?? null,
          });
        } catch (err) {
          this.logger.error(
            { err, requestId: getRequestId(req) },
            'Failed to write admin audit row',
          );
          Sentry.captureException(err, { tags: { requestId: getRequestId(req) } });
          throw new HttpException(
            {
              code: 'AUDIT_WRITE_FAILED',
              message: 'The change was applied but could not be audited. Please retry.',
            },
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        }
        return body;
      }),
    );
  }
}
