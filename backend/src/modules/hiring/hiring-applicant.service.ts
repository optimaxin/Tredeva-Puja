import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import type { DocumentKind } from '../../db/schema/pandit-enums.js';
import { MAX_DOCUMENT_BYTES } from '../pandits/constants.js';
import {
  applicationLocked,
  applicationNotFound,
  documentLimit,
  documentNotFound,
  unsupportedFileType,
} from '../pandits/errors.js';
import { EXTENSION, sniffMime } from '../pandits/files.js';
import {
  PRIVATE_FILE_STORAGE,
  type PrivateFileStorage,
} from '../pandits/storage/private-file-storage.js';
import type { DocumentSummary } from '../pandits/dto/schemas.js';
import { generateAccessToken, hashAccessToken, looksLikeAccessToken } from './access-token.js';
import { CAPTCHA_VERIFIER, type CaptchaVerifier } from './captcha.js';
import { MAX_HIRING_DOCUMENTS_PER_MULTI_KIND } from './constants.js';
import type { CreateDraftInput, HiringApplicationView, PatchHiringInput } from './dto/schemas.js';
import { captchaFailed, duplicateApplication } from './errors.js';
import { HiringViewService, toHiringDocumentSummary } from './hiring-view.service.js';
import { HiringWorkflowService } from './hiring-workflow.service.js';
import { isHiringEditable } from './hiring-state-machine.js';
import { generateReferenceCode, normalizeReference } from './reference-code.js';
import {
  DuplicateHiringIdentityError,
  HIRING_REPOSITORY,
  ReferenceCodeTakenError,
  type HiringRepository,
} from './repositories/hiring.repository.js';
import type { HiringPatch, HiringRecord } from './repositories/records.js';

const EDITABLE = ['draft', 'changes_requested'] as ('draft' | 'changes_requested')[];

/** The public applicant's side: drafts, edits, document uploads, submit and the status check. */
@Injectable()
export class HiringApplicantService {
  constructor(
    @Inject(HIRING_REPOSITORY) private readonly hiring: HiringRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(PRIVATE_FILE_STORAGE) private readonly storage: PrivateFileStorage,
    @Inject(CAPTCHA_VERIFIER) private readonly captcha: CaptchaVerifier,
    private readonly view: HiringViewService,
    private readonly workflow: HiringWorkflowService,
  ) {}

  /**
   * Creates a draft and returns the access token ONCE (only its sha256 is stored). A filled
   * honeypot gets a convincing fake success and nothing is stored, so a bot learns nothing.
   */
  async createDraft(
    input: CreateDraftInput,
    ip: string | null,
  ): Promise<{ id: string; referenceCode: string; accessToken: string }> {
    if (input.website && input.website.trim() !== '') {
      return {
        id: randomUUID(),
        referenceCode: generateReferenceCode(),
        accessToken: generateAccessToken().token,
      };
    }
    if (this.captcha.isEnabled() && !(await this.captcha.verify(input.turnstileToken, ip))) {
      throw captchaFailed();
    }
    const { token, hash } = generateAccessToken();
    for (let attempt = 0; attempt < 5; attempt++) {
      const referenceCode = generateReferenceCode();
      try {
        const record = await this.hiring.create({ referenceCode, accessTokenHash: hash });
        return { id: record.id, referenceCode: record.referenceCode, accessToken: token };
      } catch (err) {
        if (!(err instanceof ReferenceCodeTakenError)) throw err;
      }
    }
    throw new Error('could not allocate a unique reference code');
  }

  /** Resolves the applicant from an access token. Null for a malformed or unknown token. */
  async authenticate(token: string | undefined): Promise<HiringRecord | null> {
    if (!looksLikeAccessToken(token)) return null;
    return this.hiring.findByTokenHash(hashAccessToken(token));
  }

  get(record: HiringRecord): Promise<HiringApplicationView> {
    return this.view.application(record);
  }

  async patch(
    record: HiringRecord,
    input: PatchHiringInput,
    ip: string | null,
  ): Promise<HiringApplicationView> {
    if (!isHiringEditable(record.status)) throw applicationLocked();
    const { phone, email, panNumber, aadhaarNumber, consent, ...rest } = input;
    const patch: HiringPatch = { ...rest };
    if (phone !== undefined) {
      patch.phoneEnc = this.crypto.encrypt(PII_FIELDS.userPhone, phone);
      patch.phoneHash = this.crypto.phoneHash(phone);
    }
    if (email !== undefined) {
      patch.emailEnc = this.crypto.encrypt(PII_FIELDS.userEmail, email);
      patch.emailHash = this.crypto.emailHash(email);
    }
    if (panNumber !== undefined) {
      patch.panEnc = this.crypto.encrypt(PII_FIELDS.panditPan, panNumber);
      patch.panHash = this.crypto.panHash(panNumber);
      patch.panLast4 = panNumber.slice(-4);
    }
    // The Aadhaar number is hashed and dropped: it is never stored or returned.
    if (aadhaarNumber !== undefined) patch.aadhaarHash = this.crypto.aadhaarHash(aadhaarNumber);
    if (consent) {
      patch.consentAcceptedAt = new Date();
      patch.consentIp = ip;
    }
    // Travel: the radius only exists for someone who travels outside their city. Saying "no" clears any
    // radius (and ignores one sent alongside it) instead of failing, so a stale radius can never linger.
    const outsideCity = patch.travelOutsideCity ?? record.travelOutsideCity;
    if (patch.travelOutsideCity === false) patch.travelRadiusKm = null;
    else if (patch.travelRadiusKm !== undefined && outsideCity !== true)
      patch.travelRadiusKm = null;
    let updated: HiringRecord | null;
    try {
      updated = await this.hiring.update(record.id, patch, EDITABLE);
    } catch (err) {
      if (err instanceof DuplicateHiringIdentityError) throw duplicateApplication();
      throw err;
    }
    if (!updated) throw applicationLocked();
    return this.view.application(updated);
  }

  async saveDocument(
    record: HiringRecord,
    kind: DocumentKind,
    body: Buffer,
    declaredMime: string,
    replaceId?: string,
  ): Promise<DocumentSummary> {
    if (body.length === 0 || body.length > MAX_DOCUMENT_BYTES) throw unsupportedFileType();
    const mime = sniffMime(body);
    // The bytes must match what the client declared: no renamed executables, no mislabelled files.
    if (!mime || mime !== declaredMime.split(';')[0]?.trim().toLowerCase()) {
      throw unsupportedFileType();
    }
    if (!isHiringEditable(record.status)) throw applicationLocked();

    const path = `applications/${record.id}/${kind}-${randomUUID()}.${EXTENSION[mime]}`;
    await this.storage.put(path, body, mime);
    let result;
    try {
      result = await this.hiring.saveDocument({
        applicationId: record.id,
        kind,
        storagePath: path,
        mimeType: mime,
        sizeBytes: body.length,
        replaceId,
        maxPerMultiKind: MAX_HIRING_DOCUMENTS_PER_MULTI_KIND,
        onlyStatuses: EDITABLE,
      });
    } catch (err) {
      await this.storage.remove(path);
      throw err;
    }
    if (!result.ok) {
      await this.storage.remove(path);
      if (result.reason === 'locked') throw applicationLocked();
      if (result.reason === 'limit') throw documentLimit(MAX_HIRING_DOCUMENTS_PER_MULTI_KIND);
      if (result.reason === 'not_found') throw applicationNotFound();
      throw documentNotFound();
    }
    if (result.replaced) await this.storage.remove(result.replaced.storagePath);
    return toHiringDocumentSummary(result.document);
  }

  async removeDocument(record: HiringRecord, documentId: string): Promise<void> {
    const result = await this.hiring.removeDocument(record.id, documentId, EDITABLE);
    if (!result.ok) throw result.reason === 'locked' ? applicationLocked() : documentNotFound();
    await this.storage.remove(result.document.storagePath);
  }

  async submit(record: HiringRecord): Promise<HiringApplicationView> {
    const submitted = await this.workflow.submit(record.id);
    return this.view.application(submitted);
  }

  /**
   * The tiny public status view. Any mismatch (unknown reference, wrong token, malformed input) is
   * the same 404, so neither a reference code nor a token can be probed.
   */
  async publicStatus(
    reference: string,
    token: string | undefined,
  ): Promise<{
    status: HiringRecord['status'];
    reviewNote: string | null;
    interview: { scheduledAt: string; meetUrl: string } | null;
  }> {
    const code = normalizeReference(reference);
    const byToken = await this.authenticate(token);
    if (!code || !byToken || byToken.referenceCode !== code) throw applicationNotFound();
    const view = await this.view.application(byToken);
    return { status: view.status, reviewNote: view.reviewNote, interview: view.interview };
  }
}
