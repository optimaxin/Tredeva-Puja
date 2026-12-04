import { randomUUID } from 'node:crypto';
import { redactPii } from '../../admin/pii-mask.js';
import type { AuditBuilder, CrudResult } from '../../bookings/repositories/bookings.repository.js';
import type { TxAudit } from '../../bookings/repositories/records.js';
import type {
  NewTrustFlag,
  TrustFlagRecord,
  TrustListQuery,
  TrustRepository,
  TrustResolution,
} from '../trust.repository.js';

export class InMemoryTrustRepository implements TrustRepository {
  readonly flags: TrustFlagRecord[] = [];
  readonly audits: (TxAudit & { actorId: string })[] = [];
  /** Throw from the next resolve after the change was computed (proves nothing is half applied). */
  auditFault: Error | null = null;

  createFlag(f: NewTrustFlag): Promise<{ flag: TrustFlagRecord; created: boolean }> {
    const dup =
      (f.messageId && this.flags.find((x) => x.messageId === f.messageId && x.kind === f.kind)) ||
      (f.dedupeKey && this.flags.find((x) => x.dedupeKey === f.dedupeKey && x.kind === f.kind));
    if (dup) return Promise.resolve({ flag: dup, created: false });
    const flag: TrustFlagRecord = {
      subjectPanditId: null,
      dedupeKey: null,
      ...f,
      id: randomUUID(),
      status: 'open',
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
    };
    this.flags.push(flag);
    return Promise.resolve({ flag, created: true });
  }

  countByUserBooking(bookingId: string, userId: string, kind: TrustFlagRecord['kind']) {
    return Promise.resolve(
      this.flags.filter((f) => f.bookingId === bookingId && f.userId === userId && f.kind === kind).length,
    );
  }

  escalateOpen(bookingId: string, userId: string, kind: TrustFlagRecord['kind']) {
    let n = 0;
    for (const f of this.flags) {
      if (f.bookingId === bookingId && f.userId === userId && f.kind === kind && f.status === 'open' && f.severity === 'normal') {
        f.severity = 'high';
        n++;
      }
    }
    return Promise.resolve(n);
  }

  list(q: TrustListQuery): Promise<TrustFlagRecord[]> {
    const rows = this.flags
      .filter((f) => !q.status || f.status === q.status)
      .filter((f) => !q.kind || f.kind === q.kind)
      .filter((f) => !q.subjectPanditId || f.subjectPanditId === q.subjectPanditId)
      .filter(
        (f) =>
          !q.after ||
          f.createdAt < q.after.ts ||
          (f.createdAt.getTime() === q.after.ts.getTime() && f.id < q.after.id),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
    return Promise.resolve(rows.slice(0, q.limit));
  }

  find(id: string): Promise<TrustFlagRecord | null> {
    return Promise.resolve(this.flags.find((f) => f.id === id) ?? null);
  }

  resolveAudited(
    id: string,
    r: TrustResolution,
    audit: AuditBuilder<TrustFlagRecord>,
  ): Promise<CrudResult<TrustFlagRecord, 'not_found'>> {
    const flag = this.flags.find((f) => f.id === id);
    if (!flag) return Promise.resolve({ ok: false, reason: 'not_found' });
    const before = { ...flag };
    const after: TrustFlagRecord = {
      ...flag,
      status: r.status,
      reviewedBy: r.reviewerId,
      reviewedAt: r.at,
      reviewNote: r.note,
    };
    const a = audit(before, after);
    if (this.auditFault) return Promise.reject(this.auditFault);
    Object.assign(flag, after);
    this.audits.push({ ...a, before: redactPii(a.before), after: redactPii(a.after), actorId: r.reviewerId });
    return Promise.resolve({ ok: true, value: flag });
  }
}
