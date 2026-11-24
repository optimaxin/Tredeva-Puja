import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ne, notInArray, or, sql } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import type { Role } from '../../../db/schema/enums.js';
import { HIRING_STATUSES, type HiringStatus } from '../../../db/schema/hiring-enums.js';
import {
  hiringApplications,
  hiringDocuments,
  hiringInterviews,
  hiringStatusEvents,
} from '../../../db/schema/hiring.js';
import {
  panditDocuments,
  panditProfiles,
  panditStatusEvents,
  panditWeeklyAvailability,
} from '../../../db/schema/pandits.js';
import { userRoles, users } from '../../../db/schema/users.js';
import { redactPii } from '../../admin/pii-mask.js';
import { uniqueViolationConstraint } from '../../pandits/drizzle/pg-errors.js';
import type { TxAudit } from '../../pandits/repositories/records.js';
import {
  DuplicateHiringIdentityError,
  ReferenceCodeTakenError,
  type CreateAccountInput,
  type CreateAccountResult,
  type HiringDocumentReviewInput,
  type HiringListQuery,
  type HiringListRow,
  type HiringRepository,
  type HiringTransitionInput,
  type HiringTransitionResult,
  type MarkPasswordIssuedInput,
  type RemoveHiringDocumentResult,
  type SaveHiringDocumentInput,
  type SaveHiringDocumentResult,
} from '../repositories/hiring.repository.js';
import type {
  HiringDocumentRecord,
  HiringEventRecord,
  HiringInterviewRecord,
  HiringPatch,
  HiringRecord,
} from '../repositories/records.js';

function nullableNumber(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

const applicationColumns = {
  id: hiringApplications.id,
  referenceCode: hiringApplications.referenceCode,
  status: hiringApplications.status,
  fullName: hiringApplications.fullName,
  phoneEnc: hiringApplications.phoneEnc,
  phoneHash: hiringApplications.phoneHash,
  emailEnc: hiringApplications.emailEnc,
  emailHash: hiringApplications.emailHash,
  city: hiringApplications.city,
  state: hiringApplications.state,
  dateOfBirth: hiringApplications.dateOfBirth,
  gender: hiringApplications.gender,
  bio: hiringApplications.bio,
  education: hiringApplications.education,
  experienceYears: hiringApplications.experienceYears,
  specializations: hiringApplications.specializations,
  languages: hiringApplications.languages,
  serviceLatitude: sql<
    number | null
  >`ST_Y(${hiringApplications.serviceLocation}::geometry)`.mapWith(nullableNumber),
  serviceLongitude: sql<
    number | null
  >`ST_X(${hiringApplications.serviceLocation}::geometry)`.mapWith(nullableNumber),
  serviceRadiusKm: hiringApplications.serviceRadiusKm,
  serviceAddressText: hiringApplications.serviceAddressText,
  weeklyAvailability: hiringApplications.weeklyAvailability,
  panEnc: hiringApplications.panEnc,
  panHash: hiringApplications.panHash,
  panLast4: hiringApplications.panLast4,
  aadhaarHash: hiringApplications.aadhaarHash,
  consentAcceptedAt: hiringApplications.consentAcceptedAt,
  reviewNote: hiringApplications.reviewNote,
  submittedAt: hiringApplications.submittedAt,
  userId: hiringApplications.userId,
  createdAt: hiringApplications.createdAt,
};

const documentColumns = {
  id: hiringDocuments.id,
  applicationId: hiringDocuments.applicationId,
  kind: hiringDocuments.kind,
  storagePath: hiringDocuments.storagePath,
  mimeType: hiringDocuments.mimeType,
  sizeBytes: hiringDocuments.sizeBytes,
  review: hiringDocuments.review,
  reviewNote: hiringDocuments.reviewNote,
  createdAt: hiringDocuments.createdAt,
};

const interviewColumns = {
  id: hiringInterviews.id,
  applicationId: hiringInterviews.applicationId,
  scheduledAt: hiringInterviews.scheduledAt,
  meetUrl: hiringInterviews.meetUrl,
  outcome: hiringInterviews.outcome,
  note: hiringInterviews.note,
  createdAt: hiringInterviews.createdAt,
};

const eventColumns = {
  id: hiringStatusEvents.id,
  applicationId: hiringStatusEvents.applicationId,
  fromStatus: hiringStatusEvents.fromStatus,
  toStatus: hiringStatusEvents.toStatus,
  action: hiringStatusEvents.action,
  note: hiringStatusEvents.note,
  actorUserId: hiringStatusEvents.actorUserId,
  createdAt: hiringStatusEvents.createdAt,
};

/** Statuses whose PAN/Aadhaar hash is held exclusively (the partial unique indexes' predicate). */
const NOT_HOLDING: HiringStatus[] = ['draft', 'rejected'];

/** A correlated subquery needs the OUTER id (see the pandits repository for the same trap). */
const OUTER_APPLICATION_ID = sql.raw('"hiring_applications"."id"');

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const CODE = /^TP-[A-Z0-9]{6}$/;

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];

function identityField(constraint: string | undefined): 'pan' | 'aadhaar' | null {
  if (!constraint) return null;
  if (constraint.includes('pan_hash')) return 'pan';
  if (constraint.includes('aadhaar_hash')) return 'aadhaar';
  return null;
}

@Injectable()
export class DrizzleHiringRepository implements HiringRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  async create(input: { referenceCode: string; accessTokenHash: string }): Promise<HiringRecord> {
    try {
      const [row] = await this.db
        .insert(hiringApplications)
        .values({ referenceCode: input.referenceCode, accessTokenHash: input.accessTokenHash })
        .returning({ id: hiringApplications.id });
      if (!row) throw new Error('hiring insert returned no row');
      const record = await this.findById(row.id);
      if (!record) throw new Error('hiring application missing after insert');
      return record;
    } catch (err) {
      if (uniqueViolationConstraint(err)?.includes('reference_code')) {
        throw new ReferenceCodeTakenError();
      }
      throw err;
    }
  }

  async findById(id: string): Promise<HiringRecord | null> {
    const [row] = await this.db
      .select(applicationColumns)
      .from(hiringApplications)
      .where(eq(hiringApplications.id, id))
      .limit(1);
    return row ?? null;
  }

  async findByTokenHash(hash: string): Promise<HiringRecord | null> {
    const [row] = await this.db
      .select(applicationColumns)
      .from(hiringApplications)
      .where(eq(hiringApplications.accessTokenHash, hash))
      .limit(1);
    return row ?? null;
  }

  async findByReference(referenceCode: string): Promise<HiringRecord | null> {
    const [row] = await this.db
      .select(applicationColumns)
      .from(hiringApplications)
      .where(eq(hiringApplications.referenceCode, referenceCode))
      .limit(1);
    return row ?? null;
  }

  async update(
    id: string,
    patch: HiringPatch,
    onlyStatuses: HiringStatus[],
  ): Promise<HiringRecord | null> {
    const { serviceLocation, ...rest } = patch;
    const values: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) values[k] = v;
    if (serviceLocation !== undefined) values.serviceLocation = serviceLocation;
    try {
      return await this.db.transaction(async (tx) => {
        const [current] = await tx
          .select({ status: hiringApplications.status })
          .from(hiringApplications)
          .where(eq(hiringApplications.id, id))
          .for('update');
        if (!current || !onlyStatuses.includes(current.status)) return null;

        // Explicit check first (a clear error); the partial unique indexes are the backstop.
        if (typeof values.panHash === 'string') {
          await this.assertIdentityFree(tx, id, 'pan', values.panHash);
        }
        if (typeof values.aadhaarHash === 'string') {
          await this.assertIdentityFree(tx, id, 'aadhaar', values.aadhaarHash);
        }
        if (Object.keys(values).length > 0) {
          await tx.update(hiringApplications).set(values).where(eq(hiringApplications.id, id));
        }
        const [row] = await tx
          .select(applicationColumns)
          .from(hiringApplications)
          .where(eq(hiringApplications.id, id));
        return row ?? null;
      });
    } catch (err) {
      const field = identityField(uniqueViolationConstraint(err));
      if (field) throw new DuplicateHiringIdentityError(field);
      throw err;
    }
  }

  /** Another open application, or an existing pandit, already holds this identity. */
  private async assertIdentityFree(
    tx: Tx,
    id: string,
    field: 'pan' | 'aadhaar',
    hash: string,
  ): Promise<void> {
    const appCol = field === 'pan' ? hiringApplications.panHash : hiringApplications.aadhaarHash;
    const panditCol = field === 'pan' ? panditProfiles.panHash : panditProfiles.aadhaarHash;
    const [otherApplication] = await tx
      .select({ id: hiringApplications.id })
      .from(hiringApplications)
      .where(
        and(
          eq(appCol, hash),
          ne(hiringApplications.id, id),
          notInArray(hiringApplications.status, NOT_HOLDING),
        ),
      )
      .limit(1);
    const [pandit] = otherApplication
      ? [undefined]
      : await tx
          .select({ id: panditProfiles.id })
          .from(panditProfiles)
          .where(eq(panditCol, hash))
          .limit(1);
    if (otherApplication || pandit) throw new DuplicateHiringIdentityError(field);
  }

  listDocuments(applicationId: string): Promise<HiringDocumentRecord[]> {
    return this.db
      .select(documentColumns)
      .from(hiringDocuments)
      .where(eq(hiringDocuments.applicationId, applicationId))
      .orderBy(asc(hiringDocuments.createdAt), asc(hiringDocuments.id));
  }

  async findDocument(
    applicationId: string,
    documentId: string,
  ): Promise<HiringDocumentRecord | null> {
    const [row] = await this.db
      .select(documentColumns)
      .from(hiringDocuments)
      .where(
        and(eq(hiringDocuments.id, documentId), eq(hiringDocuments.applicationId, applicationId)),
      );
    return row ?? null;
  }

  async saveDocument(input: SaveHiringDocumentInput): Promise<SaveHiringDocumentResult> {
    return this.db.transaction(async (tx): Promise<SaveHiringDocumentResult> => {
      const [app] = await tx
        .select({ status: hiringApplications.status })
        .from(hiringApplications)
        .where(eq(hiringApplications.id, input.applicationId))
        .for('update');
      if (!app) return { ok: false, reason: 'not_found' };
      if (!input.onlyStatuses.includes(app.status)) return { ok: false, reason: 'locked' };

      const ofKind = await tx
        .select(documentColumns)
        .from(hiringDocuments)
        .where(
          and(
            eq(hiringDocuments.applicationId, input.applicationId),
            eq(hiringDocuments.kind, input.kind),
          ),
        );
      const single = input.kind === 'photo' || input.kind === 'aadhaar' || input.kind === 'pan';
      let replaced: HiringDocumentRecord | null = null;
      if (single) {
        replaced = ofKind[0] ?? null;
      } else if (input.replaceId) {
        replaced = ofKind.find((d) => d.id === input.replaceId) ?? null;
        if (!replaced) return { ok: false, reason: 'replace_not_found' };
      } else if (ofKind.length >= input.maxPerMultiKind) {
        return { ok: false, reason: 'limit' };
      }
      if (replaced) await tx.delete(hiringDocuments).where(eq(hiringDocuments.id, replaced.id));
      const [document] = await tx
        .insert(hiringDocuments)
        .values({
          applicationId: input.applicationId,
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
    applicationId: string,
    documentId: string,
    onlyStatuses: HiringStatus[],
  ): Promise<RemoveHiringDocumentResult> {
    return this.db.transaction(async (tx): Promise<RemoveHiringDocumentResult> => {
      const [app] = await tx
        .select({ status: hiringApplications.status })
        .from(hiringApplications)
        .where(eq(hiringApplications.id, applicationId))
        .for('update');
      const [doc] = await tx
        .select(documentColumns)
        .from(hiringDocuments)
        .where(
          and(eq(hiringDocuments.id, documentId), eq(hiringDocuments.applicationId, applicationId)),
        );
      if (!app || !doc) return { ok: false, reason: 'not_found' };
      if (!onlyStatuses.includes(app.status)) return { ok: false, reason: 'locked' };
      await tx.delete(hiringDocuments).where(eq(hiringDocuments.id, documentId));
      return { ok: true, document: doc };
    });
  }

  async reviewDocument(input: HiringDocumentReviewInput): Promise<HiringDocumentRecord | null> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(hiringDocuments)
        .set({
          review: input.review,
          reviewNote: input.note,
          reviewedBy: input.reviewerId,
          reviewedAt: sql`now()`,
        })
        .where(
          and(
            eq(hiringDocuments.id, input.documentId),
            eq(hiringDocuments.applicationId, input.applicationId),
          ),
        )
        .returning(documentColumns);
      if (!row) return null;
      await this.insertAudit(tx, input.reviewerId, input.audit);
      return row;
    });
  }

  async transition(input: HiringTransitionInput): Promise<HiringTransitionResult> {
    try {
      return await this.db.transaction(async (tx): Promise<HiringTransitionResult> => {
        const [owner] = await tx
          .select({ id: hiringApplications.id })
          .from(hiringApplications)
          .where(eq(hiringApplications.id, input.applicationId))
          .for('update');
        if (!owner) return { ok: false, reason: 'not_found' };

        const set: Record<string, unknown> = { status: input.to };
        if (input.effects.setSubmittedAt) set.submittedAt = sql`now()`;
        if (input.reviewNote !== undefined) set.reviewNote = input.reviewNote;
        // Optimistic guard: only if nobody changed the status since the caller read it.
        const changed = await tx
          .update(hiringApplications)
          .set(set)
          .where(
            and(
              eq(hiringApplications.id, input.applicationId),
              eq(hiringApplications.status, input.from),
            ),
          )
          .returning({ id: hiringApplications.id });
        if (changed.length === 0) return { ok: false, reason: 'state_changed' };

        await tx.insert(hiringStatusEvents).values({
          applicationId: input.applicationId,
          fromStatus: input.from,
          toStatus: input.to,
          action: input.action,
          note: input.note,
          actorUserId: input.actorUserId,
        });

        const iv = input.interview;
        if (iv?.kind === 'schedule') {
          const updated = await tx
            .update(hiringInterviews)
            .set({
              scheduledAt: iv.scheduledAt,
              meetUrl: iv.meetUrl,
              note: iv.note,
              scheduledBy: input.actorUserId,
            })
            .where(
              and(
                eq(hiringInterviews.applicationId, input.applicationId),
                eq(hiringInterviews.outcome, 'scheduled'),
              ),
            )
            .returning({ id: hiringInterviews.id });
          if (updated.length === 0) {
            await tx.insert(hiringInterviews).values({
              applicationId: input.applicationId,
              scheduledAt: iv.scheduledAt,
              meetUrl: iv.meetUrl,
              note: iv.note,
              scheduledBy: input.actorUserId,
            });
          }
        } else if (iv?.kind === 'close') {
          await tx
            .update(hiringInterviews)
            .set({ outcome: iv.outcome, note: iv.note })
            .where(
              and(
                eq(hiringInterviews.applicationId, input.applicationId),
                eq(hiringInterviews.outcome, 'scheduled'),
              ),
            );
        }
        if (input.audit) await this.insertAudit(tx, input.actorUserId, input.audit);

        const [record] = await tx
          .select(applicationColumns)
          .from(hiringApplications)
          .where(eq(hiringApplications.id, input.applicationId));
        if (!record) throw new Error('hiring application vanished inside its transaction');
        return { ok: true, record };
      });
    } catch (err) {
      // Submitting (or reopening) makes the application hold its PAN/Aadhaar: the unique index decides.
      const field = identityField(uniqueViolationConstraint(err));
      if (field) throw new DuplicateHiringIdentityError(field);
      throw err;
    }
  }

  listEvents(applicationId: string): Promise<HiringEventRecord[]> {
    return this.db
      .select(eventColumns)
      .from(hiringStatusEvents)
      .where(eq(hiringStatusEvents.applicationId, applicationId))
      .orderBy(desc(hiringStatusEvents.createdAt), desc(hiringStatusEvents.id));
  }

  listInterviews(applicationId: string): Promise<HiringInterviewRecord[]> {
    return this.db
      .select(interviewColumns)
      .from(hiringInterviews)
      .where(eq(hiringInterviews.applicationId, applicationId))
      .orderBy(desc(hiringInterviews.scheduledAt));
  }

  async adminList(query: HiringListQuery): Promise<HiringListRow[]> {
    const sortCol =
      query.order === 'submitted'
        ? sql`coalesce(${hiringApplications.submittedAt}, ${hiringApplications.createdAt})`
        : sql`${hiringApplications.createdAt}`;
    const cmp = query.order === 'submitted' ? sql`>` : sql`<`;
    const rows = await this.db
      .select({
        ...applicationColumns,
        cursorTs: sql<string>`to_char((${sortCol}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        documentsTotal: sql<number>`(select count(*)::int from ${hiringDocuments} d where d.application_id = ${OUTER_APPLICATION_ID})`,
        documentsAccepted: sql<number>`(select count(*)::int from ${hiringDocuments} d where d.application_id = ${OUTER_APPLICATION_ID} and d.review = 'accepted')`,
      })
      .from(hiringApplications)
      .where(
        and(
          // Abandoned drafts would drown the queue: they are listed only when asked for.
          query.status
            ? eq(hiringApplications.status, query.status)
            : ne(hiringApplications.status, 'draft'),
          query.q
            ? CODE.test(query.q)
              ? eq(hiringApplications.referenceCode, query.q)
              : sql`${hiringApplications.fullName} ilike ${`${escapeLike(query.q)}%`} escape '\\'`
            : undefined,
          query.after
            ? sql`((${sortCol}), ${hiringApplications.id}) ${cmp} (${query.after.ts}::timestamptz, ${query.after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(
        ...(query.order === 'submitted'
          ? [asc(sortCol), asc(hiringApplications.id)]
          : [desc(sortCol), desc(hiringApplications.id)]),
      )
      .limit(query.limit);
    return rows.map(({ cursorTs, documentsTotal, documentsAccepted, ...record }) => ({
      record,
      cursorTs,
      documentsTotal: Number(documentsTotal),
      documentsAccepted: Number(documentsAccepted),
    }));
  }

  async counts(): Promise<Record<HiringStatus, number>> {
    const rows = await this.db
      .select({ status: hiringApplications.status, n: sql<number>`count(*)::int` })
      .from(hiringApplications)
      .groupBy(hiringApplications.status);
    const out = Object.fromEntries(HIRING_STATUSES.map((s) => [s, 0])) as Record<
      HiringStatus,
      number
    >;
    for (const r of rows) out[r.status] = Number(r.n);
    return out;
  }

  async createAccount(input: CreateAccountInput): Promise<CreateAccountResult> {
    try {
      return await this.db.transaction(async (tx): Promise<CreateAccountResult> => {
        const [app] = await tx
          .select(applicationColumns)
          .from(hiringApplications)
          .where(eq(hiringApplications.id, input.applicationId))
          .for('update', { of: hiringApplications });
        if (!app) return { ok: false, reason: 'not_found' };
        if (app.status !== 'passed') return { ok: false, reason: 'state_changed' };

        const [emailTaken] = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            or(eq(users.emailHash, input.loginEmailHash), eq(users.firebaseUid, input.firebaseUid)),
          )
          .limit(1);
        if (emailTaken) return { ok: false, reason: 'email_in_use' };

        const [user] = await tx
          .insert(users)
          .values({
            firebaseUid: input.firebaseUid,
            displayName: input.displayName,
            emailEnc: input.loginEmailEnc,
            emailHash: input.loginEmailHash,
            // Copied as-is: same AAD label as users.phone. NOT marked verified (no OTP happened).
            phoneEnc: app.phoneEnc,
            phoneHash: app.phoneHash,
            mustChangePassword: true,
            passwordBaselineAt: input.passwordBaselineAt,
          })
          .returning({ id: users.id });
        if (!user) throw new Error('user insert returned no row');
        await tx.insert(userRoles).values([
          { userId: user.id, role: 'customer', grantedBy: input.actorUserId },
          { userId: user.id, role: 'pandit', grantedBy: input.actorUserId },
        ]);

        const [profile] = await tx
          .insert(panditProfiles)
          .values({
            userId: user.id,
            status: 'trial_puja',
            fullName: app.fullName,
            dateOfBirth: app.dateOfBirth,
            gender: app.gender,
            bio: app.bio,
            education: app.education,
            experienceYears: app.experienceYears,
            specializations: app.specializations,
            languages: app.languages,
            serviceLocation:
              app.serviceLatitude !== null && app.serviceLongitude !== null
                ? { latitude: app.serviceLatitude, longitude: app.serviceLongitude }
                : null,
            serviceRadiusKm: app.serviceRadiusKm,
            serviceAddressText:
              app.serviceAddressText ?? ([app.city, app.state].filter(Boolean).join(', ') || null),
            panEnc: app.panEnc,
            panHash: app.panHash,
            panLast4: app.panLast4,
            aadhaarHash: app.aadhaarHash,
            submittedAt: app.submittedAt,
          })
          .returning({ id: panditProfiles.id });
        if (!profile) throw new Error('pandit profile insert returned no row');

        const docs = await tx
          .select()
          .from(hiringDocuments)
          .where(eq(hiringDocuments.applicationId, app.id));
        if (docs.length > 0) {
          await tx.insert(panditDocuments).values(
            docs.map((d) => ({
              panditId: profile.id,
              kind: d.kind,
              storagePath: d.storagePath,
              mimeType: d.mimeType,
              sizeBytes: d.sizeBytes,
              review: d.review,
              reviewNote: d.reviewNote,
              reviewedBy: d.reviewedBy,
              reviewedAt: d.reviewedAt,
            })),
          );
        }
        if (app.weeklyAvailability.length > 0) {
          await tx.insert(panditWeeklyAvailability).values(
            app.weeklyAvailability.map((w) => ({
              panditId: profile.id,
              weekday: w.weekday,
              startTime: w.start,
              endTime: w.end,
            })),
          );
        }

        await tx.insert(panditStatusEvents).values({
          panditId: profile.id,
          fromStatus: null,
          toStatus: 'trial_puja',
          action: 'account_created',
          note: null,
          actorUserId: input.actorUserId,
        });
        await tx.insert(hiringStatusEvents).values({
          applicationId: app.id,
          fromStatus: 'passed',
          toStatus: 'account_created',
          action: 'create_account',
          note: null,
          actorUserId: input.actorUserId,
        });
        await tx
          .update(hiringApplications)
          .set({ status: 'account_created', userId: user.id })
          .where(eq(hiringApplications.id, app.id));

        await this.insertAudit(tx, input.actorUserId, {
          ...input.audit,
          after: {
            ...(input.audit.after as Record<string, unknown>),
            userId: user.id,
            panditId: profile.id,
          },
        });
        const roles: Role[] = ['customer', 'pandit'];
        return { ok: true, userId: user.id, panditId: profile.id, roles };
      });
    } catch (err) {
      const constraint = uniqueViolationConstraint(err);
      if (constraint !== undefined) {
        if (identityField(constraint)) return { ok: false, reason: 'duplicate_identity' };
        if (constraint.includes('firebase_uid')) return { ok: false, reason: 'uid_in_use' };
      }
      throw err;
    }
  }

  async markPasswordIssued(input: MarkPasswordIssuedInput): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .update(users)
        .set({ mustChangePassword: true, passwordBaselineAt: input.baselineAt })
        .where(eq(users.id, input.userId))
        .returning({ id: users.id });
      if (rows.length === 0) return false;
      await this.insertAudit(tx, input.actorUserId, input.audit);
      return true;
    });
  }

  private async insertAudit(tx: Tx, actorId: string | null, a: TxAudit): Promise<void> {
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
