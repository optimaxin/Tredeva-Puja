import { Inject, Injectable, Logger } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { maskEmail, maskPhone } from '../admin/pii-mask.js';
import { toDocumentSummary } from '../pandits/view.service.js';
import { buildHiringChecklist } from './checklist.js';
import type { HiringApplicationView } from './dto/schemas.js';
import { availableHiringActions } from './hiring-state-machine.js';
import { HIRING_REPOSITORY, type HiringRepository } from './repositories/hiring.repository.js';
import type {
  HiringDocumentRecord,
  HiringInterviewRecord,
  HiringRecord,
} from './repositories/records.js';

export const toHiringDocumentSummary = (d: HiringDocumentRecord) =>
  toDocumentSummary({
    id: d.id,
    panditId: d.applicationId,
    kind: d.kind,
    storagePath: d.storagePath,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    review: d.review,
    reviewNote: d.reviewNote,
    createdAt: d.createdAt,
  });

export const toInterviewView = (i: HiringInterviewRecord) => ({
  id: i.id,
  scheduledAt: i.scheduledAt.toISOString(),
  meetUrl: i.meetUrl,
  outcome: i.outcome,
  note: i.note,
  createdAt: i.createdAt.toISOString(),
});

/** Builds the applicant's and the admin's views. Never exposes PAN, Aadhaar or the access token. */
@Injectable()
export class HiringViewService {
  private readonly logger = new Logger(HiringViewService.name);

  constructor(
    @Inject(HIRING_REPOSITORY) private readonly hiring: HiringRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
  ) {}

  private decrypt(
    field: typeof PII_FIELDS.userPhone | typeof PII_FIELDS.userEmail,
    envelope: string | null,
    id: string,
  ): string | null {
    try {
      return this.crypto.decryptNullable(field, envelope);
    } catch {
      this.logger.error(
        { applicationId: id, field },
        'Could not decrypt hiring PII; returning null',
      );
      return null;
    }
  }

  /** The applicant's own view (their own phone and email, unmasked). */
  async application(
    a: HiringRecord,
    opts: { masked?: boolean } = {},
  ): Promise<HiringApplicationView> {
    const [docs, interviews] = await Promise.all([
      this.hiring.listDocuments(a.id),
      this.hiring.listInterviews(a.id),
    ]);
    const open = interviews.find((i) => i.outcome === 'scheduled');
    const phone = this.decrypt(PII_FIELDS.userPhone, a.phoneEnc, a.id);
    const email = this.decrypt(PII_FIELDS.userEmail, a.emailEnc, a.id);
    return {
      id: a.id,
      referenceCode: a.referenceCode,
      status: a.status,
      fullName: a.fullName,
      phone: opts.masked && phone ? maskPhone(phone) : phone,
      email: opts.masked && email ? maskEmail(email) : email,
      city: a.city,
      state: a.state,
      dateOfBirth: a.dateOfBirth,
      gender: a.gender,
      bio: a.bio,
      education: a.education,
      experienceYears: a.experienceYears,
      specializations: a.specializations,
      languages: a.languages as HiringApplicationView['languages'],
      serviceLocation:
        a.serviceLatitude !== null && a.serviceLongitude !== null
          ? { latitude: a.serviceLatitude, longitude: a.serviceLongitude }
          : null,
      serviceRadiusKm: a.serviceRadiusKm,
      serviceAddressText: a.serviceAddressText,
      weeklyAvailability: a.weeklyAvailability,
      panLast4: a.panLast4,
      aadhaarProvided: a.aadhaarHash !== null,
      consentAcceptedAt: a.consentAcceptedAt?.toISOString() ?? null,
      documents: docs.map(toHiringDocumentSummary),
      reviewNote: a.reviewNote,
      interview: open
        ? { scheduledAt: open.scheduledAt.toISOString(), meetUrl: open.meetUrl }
        : null,
      checklist: buildHiringChecklist(a, docs),
      submittedAt: a.submittedAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
    };
  }

  /**
   * The admin view: phone and email masked. `includeLoginEmail` (callers with hiring.accounts only)
   * adds the applicant's real email so the create-account dialog can prefill the login email.
   */
  async adminDetail(a: HiringRecord, opts: { includeLoginEmail?: boolean } = {}) {
    const base = await this.application(a, { masked: true });
    const loginEmailSuggestion = opts.includeLoginEmail
      ? this.decrypt(PII_FIELDS.userEmail, a.emailEnc, a.id)
      : null;
    const [events, interviews] = await Promise.all([
      this.hiring.listEvents(a.id),
      this.hiring.listInterviews(a.id),
    ]);
    return {
      ...base,
      events: events.map((e) => ({
        id: e.id,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        action: e.action,
        note: e.note,
        actorUserId: e.actorUserId,
        createdAt: e.createdAt.toISOString(),
      })),
      interviews: interviews.map(toInterviewView),
      // Duplicates are rejected when the identity is saved (409 DUPLICATE_APPLICATION), so a
      // stored application never has one.
      aadhaarDuplicate: false,
      userId: a.userId,
      loginEmailSuggestion,
      availableActions: availableHiringActions(a.status, 'admin'),
    };
  }
}
