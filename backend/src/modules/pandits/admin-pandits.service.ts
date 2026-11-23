import { Inject, Injectable } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/index.js';
import type { PanditStatus } from '../../db/schema/pandit-enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import { maskEmail, maskPhone } from '../admin/pii-mask.js';
import { AUDIT_REPOSITORY, type AuditRepository } from '../users/repositories/audit.repository.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import { DOCUMENT_URL_TTL_SECONDS } from './constants.js';
import type {
  AdminPanditDetail,
  AdminPanditRow,
  BankStatusBody,
  DocumentSummary,
  BankSummary,
  ListPanditsQuery,
  ReviewDocumentInput,
  TransitionInput,
} from './dto/schemas.js';
import { applicationNotFound, documentNotFound, forbiddenMissing } from './errors.js';
import { PanditVerificationService } from './pandit-verification.service.js';
import { hasQuiz } from './prerequisites.js';
import { PANDITS_REPOSITORY, type PanditsRepository } from './repositories/pandits.repository.js';
import type { PanditRecord } from './repositories/records.js';
import {
  TRAINING_REPOSITORY,
  type TrainingRepository,
} from './repositories/training.repository.js';
import { PRIVATE_FILE_STORAGE, type PrivateFileStorage } from './storage/private-file-storage.js';
import { ACTION_PERMISSION, hasAll } from '../staff/permissions.js';
import { availableActions } from './verification-state-machine.js';
import { PanditViewService, toBankSummary, toDocumentSummary } from './view.service.js';

interface QueueCursor extends Record<string, unknown> {
  ts: string;
  id: string;
}
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isQueueCursor = (v: Record<string, unknown>): v is QueueCursor =>
  typeof v.ts === 'string' && ISO_TS.test(v.ts) && typeof v.id === 'string' && UUID.test(v.id);

@Injectable()
export class AdminPanditsService {
  constructor(
    @Inject(PANDITS_REPOSITORY) private readonly pandits: PanditsRepository,
    @Inject(TRAINING_REPOSITORY) private readonly training: TrainingRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(AUDIT_REPOSITORY) private readonly audit: AuditRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(PRIVATE_FILE_STORAGE) private readonly storage: PrivateFileStorage,
    private readonly view: PanditViewService,
    private readonly verification: PanditVerificationService,
  ) {}

  async list(query: ListPanditsQuery): Promise<Page<AdminPanditRow>> {
    const { after, limit, fetchLimit } = parsePageQuery<QueueCursor>(query, {
      validate: isQueueCursor,
      maxLimit: 50,
    });
    const rows = await this.pandits.adminList({
      status: query.status,
      q: query.q,
      // The review queue is first-come first-served; every other view is newest first.
      order: query.status === 'documents_submitted' ? 'submitted' : 'newest',
      after: after ? { ts: after.ts, id: after.id } : undefined,
      limit: fetchLimit,
    });
    const page = buildPage(rows, limit, (last) => ({ ts: last.cursorTs, id: last.record.id }));
    return {
      items: page.items.map((r) => ({
        id: r.record.id,
        userId: r.record.userId,
        fullName: r.record.fullName,
        status: r.record.status,
        serviceAddressText: r.record.serviceAddressText,
        specializations: r.record.specializations,
        languages: r.record.languages,
        submittedAt: r.record.submittedAt?.toISOString() ?? null,
        createdAt: r.record.createdAt.toISOString(),
        documentsAccepted: r.documentsAccepted,
        documentsTotal: r.documentsTotal,
      })),
      nextCursor: page.nextCursor,
    };
  }

  async counts(): Promise<{ counts: Record<PanditStatus, number> }> {
    return { counts: await this.pandits.counts() };
  }

  async detail(id: string): Promise<AdminPanditDetail> {
    const p = await this.pandits.findById(id);
    if (!p) throw applicationNotFound();
    return this.buildDetail(p);
  }

  /**
   * Mints a 5-minute signed URL. Viewing KYC is itself audited, so the audit row is written FIRST:
   * if it cannot be recorded, no URL is issued.
   */
  async documentUrl(
    actor: AuthUser,
    panditId: string,
    documentId: string,
    meta: AuditMeta,
  ): Promise<{ url: string; expiresAt: string }> {
    const doc = await this.pandits.findDocument(panditId, documentId);
    if (!doc) throw documentNotFound();
    await this.audit.insert({
      actorUserId: actor.id,
      action: 'pandit.document.view',
      targetType: 'pandit_document',
      targetId: doc.id,
      before: null,
      after: { panditId, kind: doc.kind },
      requestId: meta.requestId,
      ip: meta.ip,
    });
    const { url, expiresAt } = await this.storage.createSignedUrl(
      doc.storagePath,
      DOCUMENT_URL_TTL_SECONDS,
    );
    return { url, expiresAt: expiresAt.toISOString() };
  }

  async reviewDocument(
    actor: AuthUser,
    panditId: string,
    documentId: string,
    input: ReviewDocumentInput,
    meta: AuditMeta,
  ): Promise<DocumentSummary> {
    const before = await this.pandits.findDocument(panditId, documentId);
    if (!before) throw documentNotFound();
    const updated = await this.pandits.reviewDocument({
      panditId,
      documentId,
      review: input.review,
      note: input.note ?? null,
      reviewerId: actor.id,
      audit: {
        action: 'pandit.document.review',
        targetType: 'pandit_document',
        targetId: documentId,
        requestId: meta.requestId,
        ip: meta.ip,
        before: { panditId, kind: before.kind, review: before.review },
        after: { panditId, kind: before.kind, review: input.review, hasNote: Boolean(input.note) },
      },
    });
    if (!updated) throw documentNotFound();
    return toDocumentSummary(updated);
  }

  async setBankStatus(
    actor: AuthUser,
    panditId: string,
    input: BankStatusBody,
    meta: AuditMeta,
  ): Promise<BankSummary> {
    const before = await this.pandits.findBank(panditId);
    if (!before) throw applicationNotFound();
    const updated = await this.pandits.setBankStatus({
      panditId,
      status: input.status,
      note: input.note ?? null,
      actorId: actor.id,
      audit: {
        action: 'pandit.bank.status',
        targetType: 'pandit',
        targetId: panditId,
        requestId: meta.requestId,
        ip: meta.ip,
        before: { bankStatus: before.status },
        after: { bankStatus: input.status, hasNote: Boolean(input.note) },
      },
    });
    if (!updated) throw applicationNotFound();
    return toBankSummary(updated);
  }

  async transition(
    actor: AuthUser,
    panditId: string,
    body: TransitionInput,
    meta: AuditMeta,
  ): Promise<AdminPanditDetail> {
    // Per-action feature check: a reviewer cannot approve, an approver cannot suspend, and so on.
    const needed = ACTION_PERMISSION[body.action];
    if (!hasAll(actor.permissions, [needed])) throw forbiddenMissing([needed]);
    const record = await this.verification.adminTransition(actor, panditId, body, meta);
    return this.buildDetail(record);
  }

  private async buildDetail(p: PanditRecord): Promise<AdminPanditDetail> {
    const [
      application,
      user,
      events,
      interviews,
      modules,
      progress,
      policies,
      acks,
      prerequisites,
    ] = await Promise.all([
      this.view.application(p),
      this.users.findById(p.userId),
      this.pandits.listEvents(p.id),
      this.pandits.listInterviews(p.id),
      this.training.listModules(),
      this.training.progressFor(p.id),
      this.training.listLatestPolicies(),
      this.training.acks(p.id),
      this.verification.prerequisites(p),
    ]);
    const byModule = new Map(progress.map((x) => [x.moduleId, x]));
    return {
      ...application,
      user: {
        id: p.userId,
        displayName: user?.displayName ?? null,
        email: this.masked(PII_FIELDS.userEmail, user?.emailEnc ?? null, maskEmail),
        phone: this.masked(PII_FIELDS.userPhone, user?.phoneEnc ?? null, maskPhone),
      },
      aadhaarDuplicateOf: null,
      availableActions: availableActions(p.status, 'admin').filter((a) => a !== 'submit'),
      events: events.map((e) => ({
        id: e.id,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        action: e.action,
        note: e.note,
        actorUserId: e.actorUserId,
        createdAt: e.createdAt.toISOString(),
      })),
      interviews: interviews.map((i) => ({
        id: i.id,
        scheduledAt: i.scheduledAt.toISOString(),
        meetUrl: i.meetUrl,
        outcome: i.outcome,
        note: i.note,
        createdAt: i.createdAt.toISOString(),
      })),
      training: {
        modules: modules.map((m) => {
          const pr = byModule.get(m.id);
          return {
            moduleId: m.id,
            title: m.titleEn,
            required: m.required,
            videoCompleted: Boolean(pr?.videoCompletedAt),
            passed: hasQuiz(m) ? Boolean(pr?.passedAt) : Boolean(pr?.videoCompletedAt),
            attempts: pr?.attempts ?? 0,
            bestScorePercent: pr?.bestScorePercent ?? null,
          };
        }),
      },
      policies: policies.map((x) => ({
        policyId: x.id,
        kind: x.kind,
        version: x.version,
        required: x.required,
        acknowledgedAt: acks.get(x.id)?.toISOString() ?? null,
      })),
      prerequisites,
    };
  }

  /** Decrypts only to mask; the plaintext never leaves this method. */
  private masked(
    field: typeof PII_FIELDS.userEmail | typeof PII_FIELDS.userPhone,
    envelope: string | null,
    mask: (plain: string) => string,
  ): string | null {
    try {
      const plain = this.crypto.decryptNullable(field, envelope);
      return plain === null ? null : mask(plain);
    } catch {
      return null;
    }
  }
}
