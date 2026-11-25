import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import type { DocumentKind, PanditStatus } from '../../db/schema/pandit-enums.js';
import { MAX_DOCUMENTS_PER_MULTI_KIND } from '../../db/schema/pandit-enums.js';
import {
  FUND_ACCOUNT_VALIDATOR,
  type FundAccountValidator,
} from './bank/fund-account-validator.js';
import { MAX_DOCUMENT_BYTES } from './constants.js';
import {
  POST_APPROVAL_FIELDS,
  type BankSummary,
  type DocumentSummary,
  type PanditApplication,
  type PatchApplicationInput,
  type SaveBankInput,
} from './dto/schemas.js';
import {
  alreadyClosed,
  applicationLocked,
  applicationNotFound,
  documentLimit,
  documentNotFound,
  duplicateIdentity,
  unsupportedFileType,
} from './errors.js';
import { EXTENSION, sniffMime } from './files.js';
import {
  DuplicateIdentityError,
  PANDITS_REPOSITORY,
  type PanditsRepository,
} from './repositories/pandits.repository.js';
import type { PanditProfilePatch, PanditRecord } from './repositories/records.js';
import { PRIVATE_FILE_STORAGE, type PrivateFileStorage } from './storage/private-file-storage.js';
import { toBankSummary, toDocumentSummary, PanditViewService } from './view.service.js';
import { isApplicationEditable, isPostApprovalEditable } from './verification-state-machine.js';

const PENDING: PanditStatus[] = ['pending'];
/**
 * Statuses in which only the small POST_APPROVAL_FIELDS set (bio, languages, base location + radius) can
 * change. `trial_puja` is included because admin-created accounts start there (the pandit has no map pin
 * yet and must be able to set one). verification-state-machine.ts is deliberately untouched.
 */
const POST_APPROVAL: PanditStatus[] = ['trial_puja', 'approved', 'suspended'];
const isLimitedEdit = (status: PanditStatus): boolean =>
  isPostApprovalEditable(status) || status === 'trial_puja';
/**
 * Bank details are entered AFTER the account exists (admin-created from a hiring application, so the
 * profile starts at trial_puja) and may be corrected later; saving always resets the bank status to
 * unverified so a changed account is re-checked before payouts.
 */
const BANK_EDITABLE: PanditStatus[] = ['pending', 'trial_puja', 'approved', 'suspended'];

/** The applicant's own application: profile fields, KYC documents and the bank account. */
@Injectable()
export class PanditApplicationService {
  constructor(
    @Inject(PANDITS_REPOSITORY) private readonly pandits: PanditsRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(PRIVATE_FILE_STORAGE) private readonly storage: PrivateFileStorage,
    @Inject(FUND_ACCOUNT_VALIDATOR) private readonly validator: FundAccountValidator,
    private readonly view: PanditViewService,
  ) {}

  /** The caller's own application or 404 APPLICATION_NOT_FOUND. */
  async requireOwn(userId: string): Promise<PanditRecord> {
    const record = await this.pandits.findByUserId(userId);
    if (!record) throw applicationNotFound();
    return record;
  }

  async get(userId: string): Promise<PanditApplication> {
    return this.view.application(await this.requireOwn(userId));
  }

  async start(userId: string): Promise<{ application: PanditApplication; created: boolean }> {
    const { record, created } = await this.pandits.create(userId);
    if (record.status === 'deactivated') throw alreadyClosed();
    return { application: await this.view.application(record), created };
  }

  async patch(userId: string, input: PatchApplicationInput): Promise<PanditApplication> {
    const record = await this.requireOwn(userId);
    const keys = Object.keys(input);
    if (isApplicationEditable(record.status)) {
      // all fields editable
    } else if (isLimitedEdit(record.status)) {
      const locked = keys.filter((k) => !(POST_APPROVAL_FIELDS as readonly string[]).includes(k));
      if (locked.length > 0) {
        throw applicationLocked(
          `At this stage only ${POST_APPROVAL_FIELDS.join(', ')} can be changed (not: ${locked.join(', ')})`,
        );
      }
    } else {
      throw applicationLocked();
    }

    const { panNumber, aadhaarNumber, ...fields } = input;
    const patch: PanditProfilePatch = { ...fields };
    if (panNumber !== undefined) {
      patch.panEnc = this.crypto.encrypt(PII_FIELDS.panditPan, panNumber);
      patch.panHash = this.crypto.panHash(panNumber);
      patch.panLast4 = panNumber.slice(-4);
    }
    // The Aadhaar number is hashed and dropped: it is never stored or returned.
    if (aadhaarNumber !== undefined) patch.aadhaarHash = this.crypto.aadhaarHash(aadhaarNumber);

    const allowed = isApplicationEditable(record.status) ? PENDING : POST_APPROVAL;
    let updated: PanditRecord | null;
    try {
      updated = await this.pandits.update(record.id, patch, allowed);
    } catch (err) {
      if (err instanceof DuplicateIdentityError) throw duplicateIdentity();
      throw err;
    }
    if (!updated) throw applicationLocked();
    return this.view.application(updated);
  }

  async saveDocument(
    userId: string,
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
    const record = await this.requireOwn(userId);
    if (!isApplicationEditable(record.status)) throw applicationLocked();

    const path = `${record.id}/${kind}/${randomUUID()}.${EXTENSION[mime]}`;
    await this.storage.put(path, body, mime);
    let result;
    try {
      result = await this.pandits.saveDocument({
        panditId: record.id,
        kind,
        storagePath: path,
        mimeType: mime,
        sizeBytes: body.length,
        replaceId,
        maxPerMultiKind: MAX_DOCUMENTS_PER_MULTI_KIND,
        onlyStatuses: PENDING,
      });
    } catch (err) {
      await this.storage.remove(path);
      throw err;
    }
    if (!result.ok) {
      await this.storage.remove(path);
      if (result.reason === 'locked') throw applicationLocked();
      if (result.reason === 'limit') throw documentLimit(MAX_DOCUMENTS_PER_MULTI_KIND);
      throw documentNotFound();
    }
    if (result.replaced) await this.storage.remove(result.replaced.storagePath);
    return toDocumentSummary(result.document);
  }

  async removeDocument(userId: string, documentId: string): Promise<void> {
    const record = await this.requireOwn(userId);
    const result = await this.pandits.removeDocument(record.id, documentId, PENDING);
    if (!result.ok) throw result.reason === 'locked' ? applicationLocked() : documentNotFound();
    await this.storage.remove(result.document.storagePath);
  }

  async saveBank(userId: string, input: SaveBankInput): Promise<BankSummary> {
    const record = await this.requireOwn(userId);
    if (!BANK_EDITABLE.includes(record.status)) throw applicationLocked();
    const check = await this.validator.validate({
      accountHolder: input.accountHolder,
      accountNumber: input.accountNumber,
      ifsc: input.ifsc,
    });
    const saved = await this.pandits.saveBank(
      record.id,
      {
        accountHolder: input.accountHolder,
        accountNumberEnc: this.crypto.encrypt(PII_FIELDS.panditBankAccount, input.accountNumber),
        accountLast4: input.accountNumber.slice(-4),
        ifsc: input.ifsc,
        bankName: input.bankName,
        status: check.status,
        statusNote: check.note,
      },
      BANK_EDITABLE,
    );
    if (!saved) throw applicationLocked();
    return toBankSummary(saved);
  }
}
