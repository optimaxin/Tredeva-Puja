import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { PANDIT_STATUSES, type PanditStatus } from '../../../db/schema/pandit-enums.js';
import {
  panditBankAccounts,
  panditBlockedDates,
  panditDocuments,
  panditInterviews,
  panditProfiles,
  panditStatusEvents,
  panditWeeklyAvailability,
} from '../../../db/schema/pandits.js';
import { userRoles, users } from '../../../db/schema/users.js';
import type { Role } from '../../../db/schema/enums.js';
import { ROLES } from '../../../db/schema/enums.js';
import { redactPii } from '../../admin/pii-mask.js';
import {
  DuplicateIdentityError,
  type AdminListQuery,
  type AdminListRow,
  type BankStatusInput,
  type DocumentReviewInput,
  type PanditsRepository,
  type RemoveDocumentResult,
  type SaveBankInput,
  type SaveDocumentInput,
  type SaveDocumentResult,
  type TransitionInput,
  type TransitionResult,
} from '../repositories/pandits.repository.js';
import type {
  BankRecord,
  BlockedDateRecord,
  DocumentRecord,
  InterviewRecord,
  PanditProfilePatch,
  PanditRecord,
  StatusEventRecord,
  TxAudit,
  WeeklyWindowRecord,
} from '../repositories/records.js';
import { uniqueViolationConstraint } from './pg-errors.js';

const profileColumns = {
  id: panditProfiles.id,
  userId: panditProfiles.userId,
  status: panditProfiles.status,
  fullName: panditProfiles.fullName,
  dateOfBirth: panditProfiles.dateOfBirth,
  gender: panditProfiles.gender,
  bio: panditProfiles.bio,
  education: panditProfiles.education,
  experienceYears: panditProfiles.experienceYears,
  specializations: panditProfiles.specializations,
  languages: panditProfiles.languages,
  serviceLatitude: sql<number | null>`ST_Y(${panditProfiles.serviceLocation}::geometry)`.mapWith(
    nullableNumber,
  ),
  serviceLongitude: sql<number | null>`ST_X(${panditProfiles.serviceLocation}::geometry)`.mapWith(
    nullableNumber,
  ),
  serviceRadiusKm: panditProfiles.serviceRadiusKm,
  serviceAddressText: panditProfiles.serviceAddressText,
  travelOutsideCity: panditProfiles.travelOutsideCity,
  travelOutsideIndia: panditProfiles.travelOutsideIndia,
  travelRadiusKm: panditProfiles.travelRadiusKm,
  panEnc: panditProfiles.panEnc,
  panHash: panditProfiles.panHash,
  panLast4: panditProfiles.panLast4,
  aadhaarHash: panditProfiles.aadhaarHash,
  isOnline: panditProfiles.isOnline,
  reviewNote: panditProfiles.reviewNote,
  submittedAt: panditProfiles.submittedAt,
  approvedAt: panditProfiles.approvedAt,
  createdAt: panditProfiles.createdAt,
};

function nullableNumber(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

const documentColumns = {
  id: panditDocuments.id,
  panditId: panditDocuments.panditId,
  kind: panditDocuments.kind,
  storagePath: panditDocuments.storagePath,
  mimeType: panditDocuments.mimeType,
  sizeBytes: panditDocuments.sizeBytes,
  review: panditDocuments.review,
  reviewNote: panditDocuments.reviewNote,
  createdAt: panditDocuments.createdAt,
};

const bankColumns = {
  id: panditBankAccounts.id,
  panditId: panditBankAccounts.panditId,
  accountHolder: panditBankAccounts.accountHolder,
  accountNumberEnc: panditBankAccounts.accountNumberEnc,
  accountLast4: panditBankAccounts.accountLast4,
  ifsc: panditBankAccounts.ifsc,
  bankName: panditBankAccounts.bankName,
  status: panditBankAccounts.status,
  statusNote: panditBankAccounts.statusNote,
  updatedAt: panditBankAccounts.updatedAt,
};

const interviewColumns = {
  id: panditInterviews.id,
  panditId: panditInterviews.panditId,
  scheduledAt: panditInterviews.scheduledAt,
  meetUrl: panditInterviews.meetUrl,
  outcome: panditInterviews.outcome,
  note: panditInterviews.note,
  createdAt: panditInterviews.createdAt,
};

const eventColumns = {
  id: panditStatusEvents.id,
  panditId: panditStatusEvents.panditId,
  fromStatus: panditStatusEvents.fromStatus,
  toStatus: panditStatusEvents.toStatus,
  action: panditStatusEvents.action,
  note: panditStatusEvents.note,
  actorUserId: panditStatusEvents.actorUserId,
  createdAt: panditStatusEvents.createdAt,
};

const sortRoles = (roles: Role[]): Role[] =>
  [...roles].sort((a, b) => ROLES.indexOf(a) - ROLES.indexOf(b));

/** `HH:MM:SS` -> `HH:MM`. */
const hhmm = (t: string): string => t.slice(0, 5);

/**
 * A correlated subquery needs the OUTER id. `${panditProfiles.id}` renders unqualified ("id") in a
 * single-table query, which would silently bind to the subquery's own `d.id`.
 */
const OUTER_PROFILE_ID = sql.raw('"pandit_profiles"."id"');

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

@Injectable()
export class DrizzlePanditsRepository implements PanditsRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  async findById(id: string): Promise<PanditRecord | null> {
    const [row] = await this.db
      .select(profileColumns)
      .from(panditProfiles)
      .where(eq(panditProfiles.id, id))
      .limit(1);
    return row ?? null;
  }

  async findByUserId(userId: string): Promise<PanditRecord | null> {
    const [row] = await this.db
      .select(profileColumns)
      .from(panditProfiles)
      .where(eq(panditProfiles.userId, userId))
      .limit(1);
    return row ?? null;
  }

  async create(userId: string): Promise<{ record: PanditRecord; created: boolean }> {
    const inserted = await this.db
      .insert(panditProfiles)
      .values({ userId })
      .onConflictDoNothing({ target: panditProfiles.userId })
      .returning({ id: panditProfiles.id });
    const record = await this.findByUserId(userId);
    if (!record) throw new Error('pandit profile missing after insert');
    return { record, created: inserted.length > 0 };
  }

  async update(
    id: string,
    patch: PanditProfilePatch,
    onlyStatuses: PanditStatus[],
  ): Promise<PanditRecord | null> {
    const { serviceLocation, ...rest } = patch;
    const values: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) values[k] = v;
    if (serviceLocation !== undefined) {
      values.serviceLocation = serviceLocation;
    }
    try {
      return await this.db.transaction(async (tx) => {
        if (Object.keys(values).length > 0) {
          const rows = await tx
            .update(panditProfiles)
            .set(values)
            .where(and(eq(panditProfiles.id, id), inArray(panditProfiles.status, onlyStatuses)))
            .returning({ id: panditProfiles.id });
          if (rows.length === 0) return null;
        } else {
          const [ok] = await tx
            .select({ id: panditProfiles.id })
            .from(panditProfiles)
            .where(and(eq(panditProfiles.id, id), inArray(panditProfiles.status, onlyStatuses)));
          if (!ok) return null;
        }
        const [row] = await tx
          .select(profileColumns)
          .from(panditProfiles)
          .where(eq(panditProfiles.id, id));
        return row ?? null;
      });
    } catch (err) {
      const constraint = uniqueViolationConstraint(err);
      if (constraint?.includes('pan_hash')) throw new DuplicateIdentityError('pan');
      if (constraint?.includes('aadhaar_hash')) throw new DuplicateIdentityError('aadhaar');
      throw err;
    }
  }

  listDocuments(panditId: string): Promise<DocumentRecord[]> {
    return this.db
      .select(documentColumns)
      .from(panditDocuments)
      .where(eq(panditDocuments.panditId, panditId))
      .orderBy(asc(panditDocuments.createdAt), asc(panditDocuments.id));
  }

  async findDocument(panditId: string, documentId: string): Promise<DocumentRecord | null> {
    const [row] = await this.db
      .select(documentColumns)
      .from(panditDocuments)
      .where(and(eq(panditDocuments.id, documentId), eq(panditDocuments.panditId, panditId)));
    return row ?? null;
  }

  async saveDocument(input: SaveDocumentInput): Promise<SaveDocumentResult> {
    return this.db.transaction(async (tx): Promise<SaveDocumentResult> => {
      const [profile] = await tx
        .select({ status: panditProfiles.status })
        .from(panditProfiles)
        .where(eq(panditProfiles.id, input.panditId))
        .for('update');
      if (!profile) return { ok: false, reason: 'not_found' };
      if (!input.onlyStatuses.includes(profile.status)) return { ok: false, reason: 'locked' };

      const ofKind = await tx
        .select(documentColumns)
        .from(panditDocuments)
        .where(
          and(eq(panditDocuments.panditId, input.panditId), eq(panditDocuments.kind, input.kind)),
        );
      const single = input.kind === 'photo' || input.kind === 'aadhaar' || input.kind === 'pan';
      let replaced: DocumentRecord | null = null;
      if (single) {
        replaced = ofKind[0] ?? null;
      } else if (input.replaceId) {
        replaced = ofKind.find((d) => d.id === input.replaceId) ?? null;
        if (!replaced) return { ok: false, reason: 'replace_not_found' };
      } else if (ofKind.length >= input.maxPerMultiKind) {
        return { ok: false, reason: 'limit' };
      }
      if (replaced) await tx.delete(panditDocuments).where(eq(panditDocuments.id, replaced.id));
      const [document] = await tx
        .insert(panditDocuments)
        .values({
          panditId: input.panditId,
          kind: input.kind,
          storagePath: input.storagePath,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
        })
        .returning(documentColumns);
      if (!document) throw new Error('document insert returned no row');
      return { ok: true, document, replaced };
    });
  }

  async removeDocument(
    panditId: string,
    documentId: string,
    onlyStatuses: PanditStatus[],
  ): Promise<RemoveDocumentResult> {
    return this.db.transaction(async (tx): Promise<RemoveDocumentResult> => {
      const [profile] = await tx
        .select({ status: panditProfiles.status })
        .from(panditProfiles)
        .where(eq(panditProfiles.id, panditId))
        .for('update');
      const [doc] = await tx
        .select(documentColumns)
        .from(panditDocuments)
        .where(and(eq(panditDocuments.id, documentId), eq(panditDocuments.panditId, panditId)));
      if (!profile || !doc) return { ok: false, reason: 'not_found' };
      if (!onlyStatuses.includes(profile.status)) return { ok: false, reason: 'locked' };
      await tx.delete(panditDocuments).where(eq(panditDocuments.id, documentId));
      return { ok: true, document: doc };
    });
  }

  async reviewDocument(input: DocumentReviewInput): Promise<DocumentRecord | null> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(panditDocuments)
        .set({
          review: input.review,
          reviewNote: input.note,
          reviewedBy: input.reviewerId,
          reviewedAt: sql`now()`,
        })
        .where(
          and(
            eq(panditDocuments.id, input.documentId),
            eq(panditDocuments.panditId, input.panditId),
          ),
        )
        .returning(documentColumns);
      if (!row) return null;
      await this.insertAudit(tx, input.reviewerId, input.audit);
      return row;
    });
  }

  async findBank(panditId: string): Promise<BankRecord | null> {
    const [row] = await this.db
      .select(bankColumns)
      .from(panditBankAccounts)
      .where(eq(panditBankAccounts.panditId, panditId));
    return row ?? null;
  }

  async saveBank(
    panditId: string,
    data: SaveBankInput,
    onlyStatuses: PanditStatus[],
  ): Promise<BankRecord | null> {
    return this.db.transaction(async (tx) => {
      const [profile] = await tx
        .select({ status: panditProfiles.status })
        .from(panditProfiles)
        .where(eq(panditProfiles.id, panditId))
        .for('update');
      if (!profile || !onlyStatuses.includes(profile.status)) return null;
      const [row] = await tx
        .insert(panditBankAccounts)
        .values({ panditId, ...data })
        .onConflictDoUpdate({
          target: panditBankAccounts.panditId,
          set: { ...data, verifiedBy: null, verifiedAt: null },
        })
        .returning(bankColumns);
      return row ?? null;
    });
  }

  async setBankStatus(input: BankStatusInput): Promise<BankRecord | null> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(panditBankAccounts)
        .set({
          status: input.status,
          statusNote: input.note,
          verifiedBy: input.actorId,
          verifiedAt: sql`now()`,
        })
        .where(eq(panditBankAccounts.panditId, input.panditId))
        .returning(bankColumns);
      if (!row) return null;
      await this.insertAudit(tx, input.actorId, input.audit);
      return row;
    });
  }

  listEvents(panditId: string): Promise<StatusEventRecord[]> {
    return this.db
      .select(eventColumns)
      .from(panditStatusEvents)
      .where(eq(panditStatusEvents.panditId, panditId))
      .orderBy(desc(panditStatusEvents.createdAt), desc(panditStatusEvents.id));
  }

  listInterviews(panditId: string): Promise<InterviewRecord[]> {
    return this.db
      .select(interviewColumns)
      .from(panditInterviews)
      .where(eq(panditInterviews.panditId, panditId))
      .orderBy(desc(panditInterviews.scheduledAt), desc(panditInterviews.id));
  }

  async getAvailability(
    panditId: string,
  ): Promise<{ weekly: WeeklyWindowRecord[]; blocked: BlockedDateRecord[] }> {
    const [weekly, blocked] = await Promise.all([
      this.db
        .select({
          weekday: panditWeeklyAvailability.weekday,
          start: panditWeeklyAvailability.startTime,
          end: panditWeeklyAvailability.endTime,
        })
        .from(panditWeeklyAvailability)
        .where(eq(panditWeeklyAvailability.panditId, panditId))
        .orderBy(asc(panditWeeklyAvailability.weekday), asc(panditWeeklyAvailability.startTime)),
      this.db
        .select({ date: panditBlockedDates.blockedOn, reason: panditBlockedDates.reason })
        .from(panditBlockedDates)
        .where(eq(panditBlockedDates.panditId, panditId))
        .orderBy(asc(panditBlockedDates.blockedOn)),
    ]);
    return {
      weekly: weekly.map((w) => ({ weekday: w.weekday, start: hhmm(w.start), end: hhmm(w.end) })),
      blocked,
    };
  }

  async replaceWeekly(panditId: string, windows: WeeklyWindowRecord[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(panditWeeklyAvailability)
        .where(eq(panditWeeklyAvailability.panditId, panditId));
      if (windows.length > 0) {
        await tx.insert(panditWeeklyAvailability).values(
          windows.map((w) => ({
            panditId,
            weekday: w.weekday,
            startTime: w.start,
            endTime: w.end,
          })),
        );
      }
    });
  }

  async replaceBlocked(panditId: string, dates: BlockedDateRecord[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(panditBlockedDates).where(eq(panditBlockedDates.panditId, panditId));
      if (dates.length > 0) {
        await tx
          .insert(panditBlockedDates)
          .values(dates.map((d) => ({ panditId, blockedOn: d.date, reason: d.reason })));
      }
    });
  }

  async setOnline(panditId: string, online: boolean): Promise<PanditRecord | null> {
    const rows = await this.db
      .update(panditProfiles)
      .set({ isOnline: online })
      .where(and(eq(panditProfiles.id, panditId), eq(panditProfiles.status, 'approved')))
      .returning({ id: panditProfiles.id });
    if (rows.length === 0) return null;
    return this.findById(panditId);
  }

  async transition(input: TransitionInput): Promise<TransitionResult> {
    return this.db.transaction(async (tx): Promise<TransitionResult> => {
      const [owner] = await tx
        .select({ userId: panditProfiles.userId, firebaseUid: users.firebaseUid })
        .from(panditProfiles)
        .innerJoin(users, eq(users.id, panditProfiles.userId))
        .where(eq(panditProfiles.id, input.panditId))
        .for('update', { of: panditProfiles });
      if (!owner) return { ok: false, reason: 'not_found' };

      const set: Record<string, unknown> = { status: input.to };
      if (input.effects.forceOffline) set.isOnline = false;
      if (input.effects.setApprovedAt) set.approvedAt = sql`now()`;
      if (input.effects.setSubmittedAt) set.submittedAt = sql`now()`;
      if (input.reviewNote !== undefined) set.reviewNote = input.reviewNote;
      // Optimistic guard: only if nobody changed the status since the caller read it.
      const changed = await tx
        .update(panditProfiles)
        .set(set)
        .where(and(eq(panditProfiles.id, input.panditId), eq(panditProfiles.status, input.from)))
        .returning({ id: panditProfiles.id });
      if (changed.length === 0) return { ok: false, reason: 'state_changed' };

      await tx.insert(panditStatusEvents).values({
        panditId: input.panditId,
        fromStatus: input.from,
        toStatus: input.to,
        action: input.action,
        note: input.note,
        actorUserId: input.actorUserId,
      });

      const iv = input.interview;
      if (iv?.kind === 'schedule') {
        const updated = await tx
          .update(panditInterviews)
          .set({
            scheduledAt: iv.scheduledAt,
            meetUrl: iv.meetUrl,
            note: iv.note,
            scheduledBy: input.actorUserId,
          })
          .where(
            and(
              eq(panditInterviews.panditId, input.panditId),
              eq(panditInterviews.outcome, 'scheduled'),
            ),
          )
          .returning({ id: panditInterviews.id });
        if (updated.length === 0) {
          await tx.insert(panditInterviews).values({
            panditId: input.panditId,
            scheduledAt: iv.scheduledAt,
            meetUrl: iv.meetUrl,
            note: iv.note,
            scheduledBy: input.actorUserId,
          });
        }
      } else if (iv?.kind === 'close') {
        await tx
          .update(panditInterviews)
          .set({ outcome: iv.outcome, note: iv.note })
          .where(
            and(
              eq(panditInterviews.panditId, input.panditId),
              eq(panditInterviews.outcome, 'scheduled'),
            ),
          );
      }

      let roles: Role[] | null = null;
      if (input.effects.grantPanditRole) {
        await tx
          .insert(userRoles)
          .values({ userId: owner.userId, role: 'pandit', grantedBy: input.actorUserId })
          .onConflictDoNothing();
      }
      if (input.effects.revokePanditRole) {
        await tx
          .delete(userRoles)
          .where(and(eq(userRoles.userId, owner.userId), eq(userRoles.role, 'pandit')));
      }
      if (input.effects.grantPanditRole || input.effects.revokePanditRole) {
        const rows = await tx
          .select({ role: userRoles.role })
          .from(userRoles)
          .where(eq(userRoles.userId, owner.userId));
        roles = sortRoles(rows.map((r) => r.role));
      }
      if (input.audit) await this.insertAudit(tx, input.actorUserId, input.audit);

      const [profile] = await tx
        .select(profileColumns)
        .from(panditProfiles)
        .where(eq(panditProfiles.id, input.panditId));
      if (!profile) throw new Error('pandit profile vanished inside its transaction');
      return { ok: true, profile, roles, firebaseUid: owner.firebaseUid };
    });
  }

  async adminList(query: AdminListQuery): Promise<AdminListRow[]> {
    const sortCol =
      query.order === 'submitted'
        ? sql`coalesce(${panditProfiles.submittedAt}, ${panditProfiles.createdAt})`
        : sql`${panditProfiles.createdAt}`;
    const cmp = query.order === 'submitted' ? sql`>` : sql`<`;
    const rows = await this.db
      .select({
        ...profileColumns,
        cursorTs: sql<string>`to_char((${sortCol}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        documentsTotal: sql<number>`(select count(*)::int from ${panditDocuments} d where d.pandit_id = ${OUTER_PROFILE_ID})`,
        documentsAccepted: sql<number>`(select count(*)::int from ${panditDocuments} d where d.pandit_id = ${OUTER_PROFILE_ID} and d.review = 'accepted')`,
      })
      .from(panditProfiles)
      .where(
        and(
          query.status ? eq(panditProfiles.status, query.status) : undefined,
          query.q
            ? sql`${panditProfiles.fullName} ilike ${`${escapeLike(query.q)}%`} escape '\\'`
            : undefined,
          query.after
            ? sql`((${sortCol}), ${panditProfiles.id}) ${cmp} (${query.after.ts}::timestamptz, ${query.after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(
        ...(query.order === 'submitted'
          ? [asc(sortCol), asc(panditProfiles.id)]
          : [desc(sortCol), desc(panditProfiles.id)]),
      )
      .limit(query.limit);
    return rows.map(({ cursorTs, documentsTotal, documentsAccepted, ...record }) => ({
      record,
      cursorTs,
      documentsTotal: Number(documentsTotal),
      documentsAccepted: Number(documentsAccepted),
    }));
  }

  async counts(): Promise<Record<PanditStatus, number>> {
    const rows = await this.db
      .select({ status: panditProfiles.status, n: sql<number>`count(*)::int` })
      .from(panditProfiles)
      .groupBy(panditProfiles.status);
    const out = Object.fromEntries(PANDIT_STATUSES.map((s) => [s, 0])) as Record<
      PanditStatus,
      number
    >;
    for (const r of rows) out[r.status] = Number(r.n);
    return out;
  }

  private async insertAudit(tx: AuditTx, actorId: string | null, a: TxAudit): Promise<void> {
    await tx.insert(adminAuditLog).values({
      actorUserId: actorId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }
}

/** The slice of a Drizzle transaction the audit insert needs. */
type AuditTx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];
