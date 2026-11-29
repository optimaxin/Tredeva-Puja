import { Inject, Injectable, Optional } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import type { TempleDocumentKind } from '../../db/schema/temples.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { EXTENSION, sniffMime } from '../pandits/files.js';
import {
  PRIVATE_FILE_STORAGE,
  type PrivateFileStorage,
} from '../pandits/storage/private-file-storage.js';
import { DOCUMENT_URL_TTL_SECONDS, MAX_DOCUMENT_BYTES, documentKeyPrefix } from './constants.js';
import type { DocumentQuery, PutBankBody, PutVideoBody } from './dto/schemas.js';
import { bankNotOnFile, documentNotFound, templeNotFound, unsupportedFileType } from './errors.js';
import {
  TEMPLES_REPOSITORY,
  type AuditBuilder,
  type TempleOnboardingRecord,
  type TemplesRepository,
} from './repositories/temples.repository.js';
import { templeAuditSummary } from './temples-admin.service.js';
import { toOnboardingView } from './temples-view.js';

/**
 * Audit summary of onboarding. NEVER the bank number: the redactor already blanks `*enc` keys, and only last4 + IFSC are
 * named here. Keys avoid `name*`/`address*` (the redactor blanks them).
 */
const onboardingAudit = (o: TempleOnboardingRecord | null) =>
  o && {
    documentKind: o.documentKind,
    hasDocument: o.documentKey !== null,
    bankLast4: o.bankLast4,
    bankIfsc: o.bankIfsc,
    bankVerified: o.bankVerifiedAt !== null,
    videoVerified: o.videoVerifiedAt !== null,
    activated: o.activatedAt !== null,
  };

/**
 * The admin-driven onboarding steps (docs/PHASE7_CONTRACT.md, decision 5): trust document, bank (encrypted, verified by an
 * admin who attests the holder matches the trust name), video-verification notes. Every step is audited in the same
 * transaction as the change. The Route linked account is `TempleLinkedAccountService`.
 */
@Injectable()
export class TempleOnboardingService {
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLES_REPOSITORY) private readonly repo: TemplesRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(PRIVATE_FILE_STORAGE) private readonly storage: PrivateFileStorage,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private audit(
    m: AuditMeta,
    action: string,
    templeId: string,
  ): AuditBuilder<TempleOnboardingRecord> {
    return (before, after) => ({
      action,
      targetType: 'temple_onboarding',
      targetId: templeId,
      requestId: m.requestId,
      ip: m.ip,
      before: onboardingAudit(before),
      after: onboardingAudit(after),
    });
  }

  /** The first onboarding step moves a draft temple to `onboarding`. */
  private async startOnboarding(actor: AuthUser, templeId: string, m: AuditMeta): Promise<void> {
    const t = await this.repo.findTemple(templeId);
    if (!t) throw templeNotFound();
    if (t.status !== 'draft') return;
    await this.repo.setTempleStatus(templeId, 'onboarding', actor.id, (before, after) => ({
      action: 'temples.onboarding.start',
      targetType: 'temple',
      targetId: templeId,
      requestId: m.requestId,
      ip: m.ip,
      before: templeAuditSummary(before),
      after: templeAuditSummary(after),
    }));
  }

  /**
   * Stores the trust document (raw request body, PDF/JPEG/PNG/WebP up to 5 MB, type checked from the bytes) in the private
   * bucket under `temples/<id>/`. A new upload replaces the previous one (the old object is removed, best effort).
   */
  async uploadDocument(
    actor: AuthUser,
    templeId: string,
    query: DocumentQuery,
    body: unknown,
    m: AuditMeta,
  ) {
    const temple = await this.repo.findTemple(templeId);
    if (!temple) throw templeNotFound();
    if (!Buffer.isBuffer(body) || body.length === 0) throw unsupportedFileType();
    if (body.length > MAX_DOCUMENT_BYTES) throw unsupportedFileType();
    const mime = sniffMime(body);
    if (!mime) throw unsupportedFileType();
    const before = await this.repo.getOnboarding(templeId);
    const key = `${documentKeyPrefix(templeId)}${query.kind}-${this.clock().getTime()}.${EXTENSION[mime]}`;
    await this.storage.put(key, body, mime);
    const kind: TempleDocumentKind = query.kind;
    const saved = await this.repo.patchOnboarding(
      templeId,
      {
        documentKind: kind,
        documentKey: key,
        documentMime: mime,
        documentUploadedAt: this.clock(),
        documentUploadedBy: actor.id,
      },
      actor.id,
      this.audit(m, 'temples.document.upload', templeId),
    );
    if (!saved) throw templeNotFound();
    if (query.registrationNo && query.registrationNo !== temple.registrationNo) {
      await this.repo.updateTemple(
        templeId,
        { registrationNo: query.registrationNo },
        actor.id,
        (b, a) => ({
          action: 'temples.update',
          targetType: 'temple',
          targetId: templeId,
          requestId: m.requestId,
          ip: m.ip,
          before: templeAuditSummary(b),
          after: templeAuditSummary(a),
        }),
      );
    }
    if (before?.documentKey && before.documentKey !== key)
      await this.storage.remove(before.documentKey);
    await this.startOnboarding(actor, templeId, m);
    return this.view(templeId);
  }

  /** A 5 minute signed URL for the trust document. Admin only; the view itself is audited. */
  async documentUrl(actor: AuthUser, templeId: string, m: AuditMeta) {
    const o = await this.repo.getOnboarding(templeId);
    if (!o) throw templeNotFound();
    if (!o.documentKey) throw documentNotFound();
    const signed = await this.storage.createSignedUrl(o.documentKey, DOCUMENT_URL_TTL_SECONDS);
    await this.repo.writeAudit(actor.id, {
      action: 'temples.document.view',
      targetType: 'temple_onboarding',
      targetId: templeId,
      requestId: m.requestId,
      ip: m.ip,
      before: null,
      after: { documentKind: o.documentKind },
    });
    return { url: signed.url, expiresAt: signed.expiresAt.toISOString() };
  }

  /**
   * Saves the settlement bank account. The number is AES-GCM encrypted (PII envelope); only last4, IFSC and the holder
   * name stay readable. Any change resets the verification and, if a linked account exists, marks the settlement as not
   * yet submitted (so `POST /linked-account` sends the new account). Never returned, never logged.
   */
  async putBank(actor: AuthUser, templeId: string, body: PutBankBody, m: AuditMeta) {
    if (!(await this.repo.findTemple(templeId))) throw templeNotFound();
    const saved = await this.repo.patchOnboarding(
      templeId,
      {
        bankHolderName: body.holderName,
        bankIfsc: body.ifsc,
        bankAccountEnc: this.crypto.encrypt(PII_FIELDS.templeBankAccount, body.accountNumber),
        bankLast4: body.accountNumber.slice(-4),
        bankUpdatedAt: this.clock(),
        bankVerifiedAt: null,
        bankVerifiedBy: null,
      },
      actor.id,
      this.audit(m, 'temples.bank.update', templeId),
    );
    if (!saved) throw templeNotFound();
    const linked = await this.repo.getLinkedAccount(templeId);
    if (linked?.settlementSubmittedAt) {
      await this.repo.saveLinkedAccount(templeId, { settlementSubmittedAt: null }, null, null);
    }
    await this.startOnboarding(actor, templeId, m);
    return this.view(templeId);
  }

  /** The admin attests that the account holder name matches the trust's legal name (who and when are recorded). */
  async verifyBank(actor: AuthUser, templeId: string, m: AuditMeta) {
    const o = await this.repo.getOnboarding(templeId);
    if (!o) throw templeNotFound();
    if (!o.bankAccountEnc) throw bankNotOnFile();
    await this.repo.patchOnboarding(
      templeId,
      { bankVerifiedAt: this.clock(), bankVerifiedBy: actor.id },
      actor.id,
      this.audit(m, 'temples.bank.verify', templeId),
    );
    return this.view(templeId);
  }

  async putVideo(actor: AuthUser, templeId: string, body: PutVideoBody, m: AuditMeta) {
    if (!(await this.repo.findTemple(templeId))) throw templeNotFound();
    await this.repo.patchOnboarding(
      templeId,
      { videoNotes: body.notes, videoVerifiedAt: this.clock(), videoVerifiedBy: actor.id },
      actor.id,
      this.audit(m, 'temples.video.verify', templeId),
    );
    await this.startOnboarding(actor, templeId, m);
    return this.view(templeId);
  }

  async view(templeId: string) {
    const temple = await this.repo.findTemple(templeId);
    if (!temple) throw templeNotFound();
    const [o, linked] = await Promise.all([
      this.repo.getOnboarding(templeId),
      this.repo.getLinkedAccount(templeId),
    ]);
    return toOnboardingView(o, linked, temple);
  }

  /** The plain bank account number, for the Route settlement call ONLY. Decrypted here, handed over and dropped. */
  async settlementDetails(templeId: string) {
    const o = await this.repo.getOnboarding(templeId);
    if (!o?.bankAccountEnc || !o.bankIfsc || !o.bankHolderName) throw bankNotOnFile();
    return {
      accountNumber: this.crypto.decrypt(PII_FIELDS.templeBankAccount, o.bankAccountEnc),
      ifsc: o.bankIfsc,
      beneficiaryName: o.bankHolderName,
    };
  }
}
