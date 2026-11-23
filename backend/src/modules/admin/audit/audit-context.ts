import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { getRequestId } from '../../../common/http/request-id.js';
import type { AuthenticatedRequest } from '../../auth/auth.types.js';

/** What a handler tells the audit interceptor about its mutation. before/after are redacted later. */
export interface AuditRecord {
  action: string;
  targetType: string;
  targetId?: string | null;
  before?: unknown;
  after?: unknown;
}

/** Per-request facts a handler passes explicitly to services that write their own audit row. */
export interface AuditMeta {
  requestId: string | null;
  ip: string | null;
}

export interface AuditRecorder {
  /** Describes the mutation for the interceptor's audit row (use when the handler does not write one itself). */
  record(entry: AuditRecord): void;
  /** Request id and client ip, for a service that commits the audit row in its own transaction. */
  readonly meta: AuditMeta;
  /**
   * Declares that the handler already committed this request's audit row atomically with the
   * change, so AdminAuditInterceptor must not write a second one.
   */
  markCommitted(): void;
}

export interface AuditableRequest extends AuthenticatedRequest {
  auditRecord?: AuditRecord;
  /** Set via `AuditRecorder.markCommitted()`. */
  auditCommitted?: boolean;
}

/** Inject in admin mutation handlers and call `audit.record({...})` once the change succeeded. */
export const Audit = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuditRecorder => {
    const req = ctx.switchToHttp().getRequest<AuditableRequest>();
    return {
      record: (entry) => {
        req.auditRecord = entry;
      },
      meta: { requestId: getRequestId(req), ip: req.ip ?? null },
      markCommitted: () => {
        req.auditCommitted = true;
      },
    };
  },
);
