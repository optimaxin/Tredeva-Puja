import { Injectable } from '@nestjs/common';
import { and, desc, eq, lt, or, sql } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { trustFlags } from '../../../db/schema/realtime.js';
import { redactPii } from '../../admin/pii-mask.js';
import type { AuditBuilder, CrudResult } from '../../bookings/repositories/bookings.repository.js';
import type {
  NewTrustFlag,
  TrustFlagRecord,
  TrustListQuery,
  TrustRepository,
  TrustResolution,
} from '../trust.repository.js';

@Injectable()
export class DrizzleTrustRepository implements TrustRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  async createFlag(f: NewTrustFlag): Promise<{ flag: TrustFlagRecord; created: boolean }> {
    const [row] = await this.db.insert(trustFlags).values(f).onConflictDoNothing().returning();
    if (row) return { flag: row, created: true };
    // Conflicted on (message, kind) or on (kind, dedupe_key): find whichever flag already exists.
    const same = f.dedupeKey
      ? and(eq(trustFlags.dedupeKey, f.dedupeKey), eq(trustFlags.kind, f.kind))
      : and(eq(trustFlags.messageId, f.messageId ?? ''), eq(trustFlags.kind, f.kind));
    const [existing] = await this.db.select().from(trustFlags).where(same);
    if (!existing) throw new Error('trust flag conflicted without a duplicate');
    return { flag: existing, created: false };
  }

  async countByUserBooking(bookingId: string, userId: string, kind: TrustFlagRecord['kind']) {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(trustFlags)
      .where(and(eq(trustFlags.bookingId, bookingId), eq(trustFlags.userId, userId), eq(trustFlags.kind, kind)));
    return row?.n ?? 0;
  }

  async escalateOpen(bookingId: string, userId: string, kind: TrustFlagRecord['kind']) {
    const rows = await this.db
      .update(trustFlags)
      .set({ severity: 'high' })
      .where(
        and(
          eq(trustFlags.bookingId, bookingId),
          eq(trustFlags.userId, userId),
          eq(trustFlags.kind, kind),
          eq(trustFlags.status, 'open'),
          eq(trustFlags.severity, 'normal'),
        ),
      )
      .returning({ id: trustFlags.id });
    return rows.length;
  }

  list(q: TrustListQuery): Promise<TrustFlagRecord[]> {
    const older = q.after
      ? or(
          lt(trustFlags.createdAt, q.after.ts),
          and(eq(trustFlags.createdAt, q.after.ts), lt(trustFlags.id, q.after.id)),
        )
      : undefined;
    return this.db
      .select()
      .from(trustFlags)
      .where(
        and(
          q.status ? eq(trustFlags.status, q.status) : undefined,
          q.kind ? eq(trustFlags.kind, q.kind) : undefined,
          q.subjectPanditId ? eq(trustFlags.subjectPanditId, q.subjectPanditId) : undefined,
          older,
        ),
      )
      .orderBy(desc(trustFlags.createdAt), desc(trustFlags.id))
      .limit(q.limit);
  }

  async find(id: string): Promise<TrustFlagRecord | null> {
    const [row] = await this.db.select().from(trustFlags).where(eq(trustFlags.id, id));
    return row ?? null;
  }

  async resolveAudited(
    id: string,
    r: TrustResolution,
    audit: AuditBuilder<TrustFlagRecord>,
  ): Promise<CrudResult<TrustFlagRecord, 'not_found'>> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(trustFlags).where(eq(trustFlags.id, id)).for('update');
      if (!before) return { ok: false, reason: 'not_found' } as const;
      const [after] = await tx
        .update(trustFlags)
        .set({ status: r.status, reviewedBy: r.reviewerId, reviewedAt: r.at, reviewNote: r.note })
        .where(eq(trustFlags.id, id))
        .returning();
      const a = audit(before, after ?? null);
      await tx.insert(adminAuditLog).values({
        actorUserId: r.reviewerId,
        action: a.action,
        targetType: a.targetType,
        targetId: a.targetId,
        before: redactPii(a.before),
        after: redactPii(a.after),
        requestId: a.requestId,
        ip: a.ip,
      });
      return { ok: true, value: after! } as const;
    });
  }
}
