import { Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/index.js';
import type { HiringStatus } from '../../db/schema/hiring-enums.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { DOCUMENT_URL_TTL_SECONDS } from '../pandits/constants.js';
import type { DocumentSummary } from '../pandits/dto/schemas.js';
import { applicationNotFound, documentNotFound } from '../pandits/errors.js';
import {
  PRIVATE_FILE_STORAGE,
  type PrivateFileStorage,
} from '../pandits/storage/private-file-storage.js';
import { AUDIT_REPOSITORY, type AuditRepository } from '../users/repositories/audit.repository.js';
import type {
  AdminHiringDetail,
  AdminHiringRow,
  HiringTransitionBody,
  ListHiringQuery,
  ReviewHiringDocumentInput,
} from './dto/schemas.js';
import { HiringViewService, toHiringDocumentSummary } from './hiring-view.service.js';
import { HiringWorkflowService } from './hiring-workflow.service.js';
import { normalizeReference } from './reference-code.js';
import { HIRING_REPOSITORY, type HiringRepository } from './repositories/hiring.repository.js';

interface QueueCursor extends Record<string, unknown> {
  ts: string;
  id: string;
}
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isQueueCursor = (v: Record<string, unknown>): v is QueueCursor =>
  typeof v.ts === 'string' && ISO_TS.test(v.ts) && typeof v.id === 'string' && UUID.test(v.id);

/** The real applicant email is only for people who can create accounts (admins hold every permission). */
const canSeeLoginEmail = (actor: AuthUser): boolean =>
  actor.permissions.includes('hiring.accounts');

/** The admin/staff side of hiring: queue, detail, documents and the screening transitions. */
@Injectable()
export class HiringAdminService {
  constructor(
    @Inject(HIRING_REPOSITORY) private readonly hiring: HiringRepository,
    @Inject(AUDIT_REPOSITORY) private readonly audit: AuditRepository,
    @Inject(PRIVATE_FILE_STORAGE) private readonly storage: PrivateFileStorage,
    private readonly view: HiringViewService,
    private readonly workflow: HiringWorkflowService,
  ) {}

  async list(query: ListHiringQuery): Promise<Page<AdminHiringRow>> {
    const { after, limit, fetchLimit } = parsePageQuery<QueueCursor>(query, {
      validate: isQueueCursor,
      maxLimit: 50,
    });
    // A reference code (TP-XXXXXX) searches by code; anything else is a name prefix.
    const code = query.q ? normalizeReference(query.q) : null;
    const rows = await this.hiring.adminList({
      status: query.status,
      q: code ?? query.q,
      order: query.status === 'submitted' ? 'submitted' : 'newest',
      after: after ? { ts: after.ts, id: after.id } : undefined,
      limit: fetchLimit,
    });
    const page = buildPage(rows, limit, (last) => ({ ts: last.cursorTs, id: last.record.id }));
    return {
      items: page.items.map((r) => ({
        id: r.record.id,
        referenceCode: r.record.referenceCode,
        fullName: r.record.fullName,
        status: r.record.status,
        city: r.record.city,
        state: r.record.state,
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

  /** Drafts are excluded from the queue badge total but still counted per status. */
  async counts(): Promise<{ counts: Record<HiringStatus, number> }> {
    return { counts: await this.hiring.counts() };
  }

  async detail(actor: AuthUser, id: string): Promise<AdminHiringDetail> {
    const a = await this.hiring.findById(id);
    if (!a) throw applicationNotFound();
    return this.view.adminDetail(a, { includeLoginEmail: canSeeLoginEmail(actor) });
  }

  /**
   * Mints a 5-minute signed URL. Viewing KYC is itself audited, so the audit row is written FIRST:
   * if it cannot be recorded, no URL is issued.
   */
  async documentUrl(
    actor: AuthUser,
    applicationId: string,
    documentId: string,
    meta: AuditMeta,
  ): Promise<{ url: string; expiresAt: string }> {
    const doc = await this.hiring.findDocument(applicationId, documentId);
    if (!doc) throw documentNotFound();
    await this.audit.insert({
      actorUserId: actor.id,
      action: 'hiring.document.view',
      targetType: 'hiring_document',
      targetId: doc.id,
      before: null,
      after: { applicationId, kind: doc.kind },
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
    applicationId: string,
    documentId: string,
    input: ReviewHiringDocumentInput,
    meta: AuditMeta,
  ): Promise<DocumentSummary> {
    const before = await this.hiring.findDocument(applicationId, documentId);
    if (!before) throw documentNotFound();
    const updated = await this.hiring.reviewDocument({
      applicationId,
      documentId,
      review: input.review,
      note: input.note ?? null,
      reviewerId: actor.id,
      audit: {
        action: 'hiring.document.review',
        targetType: 'hiring_document',
        targetId: documentId,
        requestId: meta.requestId,
        ip: meta.ip,
        before: { review: before.review, kind: before.kind },
        after: { review: input.review, kind: before.kind, hasNote: Boolean(input.note) },
      },
    });
    if (!updated) throw documentNotFound();
    return toHiringDocumentSummary(updated);
  }

  async transition(
    actor: AuthUser,
    applicationId: string,
    body: HiringTransitionBody,
    meta: AuditMeta,
  ): Promise<AdminHiringDetail> {
    const record = await this.workflow.adminTransition(actor, applicationId, body, meta);
    return this.view.adminDetail(record, { includeLoginEmail: canSeeLoginEmail(actor) });
  }
}
