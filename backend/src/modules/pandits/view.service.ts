import { Inject, Injectable } from '@nestjs/common';
import { buildChecklist } from './checklist.js';
import type { BankSummary, DocumentSummary, PanditApplication } from './dto/schemas.js';
import { PANDITS_REPOSITORY, type PanditsRepository } from './repositories/pandits.repository.js';
import type { BankRecord, DocumentRecord, PanditRecord } from './repositories/records.js';

export const toDocumentSummary = (d: DocumentRecord): DocumentSummary => ({
  id: d.id,
  kind: d.kind,
  mimeType: d.mimeType,
  sizeBytes: d.sizeBytes,
  review: d.review,
  reviewNote: d.reviewNote,
  uploadedAt: d.createdAt.toISOString(),
});

export const toBankSummary = (b: BankRecord): BankSummary => ({
  accountHolder: b.accountHolder,
  bankName: b.bankName,
  ifsc: b.ifsc,
  last4: b.accountLast4,
  status: b.status,
  statusNote: b.statusNote,
  updatedAt: b.updatedAt.toISOString(),
});

/** Builds the pandit's own view of an application. Never exposes PAN, Aadhaar or account numbers. */
@Injectable()
export class PanditViewService {
  constructor(@Inject(PANDITS_REPOSITORY) private readonly pandits: PanditsRepository) {}

  async application(p: PanditRecord): Promise<PanditApplication> {
    const [docs, bank, interviews] = await Promise.all([
      this.pandits.listDocuments(p.id),
      this.pandits.findBank(p.id),
      this.pandits.listInterviews(p.id),
    ]);
    const open = interviews.find((i) => i.outcome === 'scheduled');
    return {
      id: p.id,
      status: p.status,
      fullName: p.fullName,
      dateOfBirth: p.dateOfBirth,
      gender: p.gender,
      bio: p.bio,
      education: p.education,
      experienceYears: p.experienceYears,
      specializations: p.specializations,
      languages: p.languages,
      serviceLocation:
        p.serviceLatitude !== null && p.serviceLongitude !== null
          ? { latitude: p.serviceLatitude, longitude: p.serviceLongitude }
          : null,
      serviceRadiusKm: p.serviceRadiusKm,
      serviceAddressText: p.serviceAddressText,
      panLast4: p.panLast4,
      aadhaarProvided: p.aadhaarHash !== null,
      isOnline: p.isOnline,
      reviewNote: p.reviewNote,
      interview: open
        ? { scheduledAt: open.scheduledAt.toISOString(), meetUrl: open.meetUrl }
        : null,
      documents: docs.map(toDocumentSummary),
      bank: bank ? toBankSummary(bank) : null,
      checklist: buildChecklist(p, docs, bank),
      submittedAt: p.submittedAt?.toISOString() ?? null,
      approvedAt: p.approvedAt?.toISOString() ?? null,
      createdAt: p.createdAt.toISOString(),
    };
  }
}
